#!/usr/bin/env python3
"""Rehearse PostgreSQL database isolation with a fresh synthetic fixture, never an existing cluster.

Requires psycopg 3 and compatible initdb/pg_ctl binaries. Example:
    python scripts/verify-demo-database-isolation.py --pg-bin /usr/lib/postgresql/17/bin

The logical export contains only the fixture table. This does not test WINTERFELL
database routing, Alembic, full PostgreSQL backups, or deployed infrastructure.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import tempfile

import psycopg
from psycopg import sql

PORT = 55476
BOOTSTRAP = "winterfell_rehearsal_bootstrap"
OWNERS = {"A": "demo_a_owner", "B": "demo_b_owner"}
CLIENTS = {"A": "demo_a_runtime", "B": "demo_b_runtime"}
DATABASES = {"A": "demo_business_a", "B": "demo_business_b", "restore": "demo_a_rehearsal"}
PLATFORM = "demo_platform"
TABLE_DDL = "CREATE TABLE public.fixture_markers (marker text PRIMARY KEY, amount integer NOT NULL)"


def check(condition: bool, message: str) -> None:
    if not condition:
        raise RuntimeError(message)


def receipt(rows: list[tuple[str, int]]) -> bytes:
    return json.dumps(rows, separators=(",", ":"), ensure_ascii=True).encode("ascii")


def main() -> None:
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--pg-bin", type=Path, help="Directory with PostgreSQL initdb and pg_ctl; defaults to PATH.")
    options = args.parse_args()
    if os.geteuid() == 0:
        args.error("initdb must run as an unprivileged local user")
    bin_paths = {name: str(options.pg_bin.resolve() / name) if options.pg_bin else shutil.which(name)
                 for name in ("initdb", "pg_ctl")}
    if any(not path or not os.access(path, os.X_OK) for path in bin_paths.values()):
        args.error("provide compatible initdb and pg_ctl using --pg-bin or PATH")
    # Completely ignore ambient libpq/application database configuration.
    for variable in list(os.environ):
        if variable.startswith("PG"):
            os.environ.pop(variable)

    with tempfile.TemporaryDirectory(prefix="wf-demo-db-", dir="/tmp") as tmp:
        work = Path(tmp)
        cluster = work / "cluster"
        credentials = {role: secrets.token_hex(24) for role in (BOOTSTRAP, *CLIENTS.values())}
        password_file = work / "bootstrap-password"
        fd = os.open(password_file, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w") as output:
            output.write(credentials[BOOTSTRAP] + "\n")

        def command(binary: str, *argv: str, check_exit: bool = True) -> subprocess.CompletedProcess:
            return subprocess.run([str(bin_paths[binary]), *argv], check=check_exit,
                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=45)

        def connect(db: str, role: str = BOOTSTRAP) -> psycopg.Connection:
            return psycopg.connect(host="127.0.0.1", sslmode="disable", port=PORT, dbname=db, user=role,
                                   password=credentials[role], connect_timeout=3, autocommit=True)

        def denied_connect(db: str, role: str) -> None:
            try:
                with connect(db, role):
                    raise RuntimeError(f"{role} unexpectedly connected to {db}")
            except psycopg.OperationalError as exc:
                # Use a positive authenticated connection separately, and verify that
                # libpq reported CONNECT privileges rather than a network/auth error.
                check("permission denied for database" in str(exc), f"Unverified CONNECT denial: {role} -> {db}")

        def rows(db: str, role: str) -> list[tuple[str, int]]:
            with connect(db, role) as connection:
                return connection.execute("SELECT marker, amount FROM public.fixture_markers ORDER BY marker").fetchall()

        def fixture(db: str, business: str, records: list[tuple[str, int]]) -> None:
            with connect(db) as connection:
                connection.execute(sql.SQL("SET ROLE {}").format(sql.Identifier(OWNERS[business])))
                connection.execute(TABLE_DDL)
                with connection.cursor() as cursor:
                    cursor.executemany("INSERT INTO public.fixture_markers (marker, amount) VALUES (%s, %s)", records)
                connection.execute(sql.SQL("GRANT USAGE ON SCHEMA public TO {}").format(sql.Identifier(CLIENTS[business])))
                connection.execute(sql.SQL("GRANT SELECT, INSERT ON public.fixture_markers TO {}")
                                   .format(sql.Identifier(CLIENTS[business])))

        try:
            command("initdb", "-D", str(cluster), "-U", BOOTSTRAP, "--auth=scram-sha-256",
                    f"--pwfile={password_file}", "--no-locale", "-E", "UTF8")
            password_file.unlink()
            # Listen only on IPv4 loopback, with SCRAM and random, ephemeral
            # credentials. An occupied port fails startup before any connection.
            pg_log = work / "postgres.log"
            try:
                command("pg_ctl", "-D", str(cluster), "-l", str(pg_log), "-w", "start", "-o",
                        f"-p {PORT} -h 127.0.0.1 -k ''")
            except subprocess.CalledProcessError as exc:
                detail = pg_log.read_text(errors="replace")[-1500:] if pg_log.exists() else ""
                raise RuntimeError(f"Temporary PostgreSQL did not start. {detail}") from exc
            with connect("postgres") as bootstrap:
                bootstrap.execute("REVOKE CONNECT ON DATABASE postgres,template1,template0 FROM PUBLIC")
                for business in ("A", "B"):
                    bootstrap.execute(sql.SQL("CREATE ROLE {} NOLOGIN").format(sql.Identifier(OWNERS[business])))
                    runtime = CLIENTS[business]
                    bootstrap.execute(sql.SQL(
                        "CREATE ROLE {} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD {}"
                    ).format(sql.Identifier(runtime), sql.Literal(credentials[runtime])))
                    claims = bootstrap.execute(
                        "SELECT rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls "
                        "FROM pg_roles WHERE rolname=%s", [runtime],
                    ).fetchone()
                    check(claims == (True, False, False, False, False, False), "Unexpected runtime role capability")

                bootstrap.execute("CREATE ROLE demo_platform_owner NOLOGIN")
                bootstrap.execute("CREATE DATABASE demo_platform OWNER demo_platform_owner TEMPLATE template0")
                bootstrap.execute("REVOKE ALL ON DATABASE demo_platform FROM PUBLIC")
                for tag, db in DATABASES.items():
                    owner = OWNERS["A" if tag == "restore" else tag]
                    runtime = CLIENTS["A" if tag == "restore" else tag]
                    bootstrap.execute(sql.SQL("CREATE DATABASE {} OWNER {} TEMPLATE template0")
                                      .format(sql.Identifier(db), sql.Identifier(owner)))
                    bootstrap.execute(sql.SQL("REVOKE ALL ON DATABASE {} FROM PUBLIC").format(sql.Identifier(db)))
                    bootstrap.execute(sql.SQL("GRANT CONNECT ON DATABASE {} TO {}")
                                      .format(sql.Identifier(db), sql.Identifier(runtime)))
                    actual = bootstrap.execute(
                        "SELECT rolname,rolcanlogin FROM pg_database JOIN pg_roles ON datdba=pg_roles.oid "
                        "WHERE datname=%s", [db],
                    ).fetchone()
                    check(actual == (owner, False), "Unexpected database ownership")
                    check(not bootstrap.execute("SELECT pg_has_role(%s,%s,'MEMBER')", [runtime, owner]).fetchone()[0],
                          "Runtime role must not inherit the database owner")

            expected: dict[str, list[tuple[str, int]]] = {
                "A": [("only-a-original", 7), ("only-a-runtime", 13)],
                "B": [("only-b-original", 19), ("only-b-runtime", 23)],
            }
            for business in ("A", "B"):
                db, runtime = DATABASES[business], CLIENTS[business]
                fixture(db, business, expected[business][:1])
                with connect(db, runtime) as connection:
                    check(not connection.execute(
                        "SELECT has_database_privilege(current_user,current_database(),'CREATE')"
                    ).fetchone()[0], "Runtime role cannot have database CREATE")
                    connection.execute("INSERT INTO public.fixture_markers VALUES (%s,%s)", expected[business][1])
                check(rows(db, runtime) == expected[business], f"Business {business} private markers differ")
                other = "B" if business == "A" else "A"
                denied_connect(DATABASES[other], runtime)
                denied_connect(PLATFORM, runtime)
                denied_connect("postgres", runtime)
            denied_connect(DATABASES["restore"], CLIENTS["B"])
            print("PASS: distinct NOLOGIN owners, restricted runtime roles, scoped INSERT/SELECT, "
                  "and seven denied out-of-scope CONNECT attempts")

            a_before = receipt(rows(DATABASES["A"], CLIENTS["A"]))
            b_read = "SELECT marker, amount FROM public.fixture_markers ORDER BY marker"
            with connect(DATABASES["B"], CLIENTS["B"]) as b_session:
                b_pid = b_session.info.backend_pid
                b_before = receipt(b_session.execute(b_read).fetchall())
                export = work / "a-fixture.json"
                export.write_bytes(a_before)
                with connect(DATABASES["restore"], CLIENTS["A"]) as connection:
                    check(connection.execute("SELECT to_regclass('public.fixture_markers')").fetchone() == (None,),
                          "Rehearsal database was not empty")
                payload = [(marker, value) for marker, value in json.loads(export.read_bytes())]
                fixture(DATABASES["restore"], "A", payload)
                check(receipt(rows(DATABASES["restore"], CLIENTS["A"])) == a_before, "Restored A markers differ")
                check(receipt(rows(DATABASES["A"], CLIENTS["A"])) == a_before, "Original A changed")
                check(receipt(b_session.execute(b_read).fetchall()) == b_before, "Business B changed")
                check(b_session.info.backend_pid == b_pid, "Business B session changed")
            print(f"PASS: A logical fixture export/replay restored {len(payload)} exact rows "
                  f"(SHA-256 {hashlib.sha256(a_before).hexdigest()}); original A unchanged")
            print(f"PASS: B kept {len(expected['B'])} exact rows and its original connection "
                  f"(SHA-256 {hashlib.sha256(b_before).hexdigest()})")
            print("Scope: synthetic fixture only; not full pg_dump/pg_restore, app routing, or production verification.")
        finally:
            if (cluster / "postmaster.pid").exists():
                command("pg_ctl", "-D", str(cluster), "-w", "-m", "fast", "stop", check_exit=False)


if __name__ == "__main__":
    main()
