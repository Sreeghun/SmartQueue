#!/usr/bin/env python3
"""Exercise dedicated demo database routing through two real local WINTERFELL APIs.

Run with the project's pinned backend dependencies and PostgreSQL binaries:
    python scripts/verify-demo-database-routing.py --pg-bin /usr/lib/postgresql/17/bin

Creates a fresh PostgreSQL cluster on loopback (default port 55484) and pre-binds ephemeral
loopback HTTP ports. Uses only local test-mode OTP and disposable synthetic data.
By default tests a same-cluster synthetic recovery snapshot. With --offline-cluster-copy,
uses independent clusters and verifies a stopped physical copy, not portable backup or HA.
"""
from __future__ import annotations

import argparse
from contextlib import ExitStack
from dataclasses import dataclass, replace
from datetime import UTC, date, datetime, timedelta
import http.client
import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from types import MappingProxyType
from uuid import uuid4

import psycopg
from psycopg import sql

HOST = "127.0.0.1"
PG_PORT = 55484
ROOT = Path(__file__).resolve().parents[1]
ORIGIN = {"Origin": "https://winterfell.test", "X-Winterfell-Web": "1"}
OTP = "640625"


@dataclass(frozen=True)
class Instance:
    tag: str
    db: str
    owner: str
    runtime: str
    owner_password: str
    runtime_password: str

    @classmethod
    def new(cls, tag: str) -> Instance:
        return cls(tag, f"demo_{tag}", f"demo_{tag}_owner", f"demo_{tag}_runtime",
                   secrets.token_hex(24), secrets.token_hex(24))


@dataclass(frozen=True)
class PublishedSlot:
    tenant: str
    slot: str
    owner: dict[str, str]
    customer: dict[str, str]
    service: str
    professional: str
    starts_at: datetime


@dataclass(frozen=True)
class Receipt(PublishedSlot):
    booking: str


def confirm(condition: bool, message: str) -> None:
    if not condition:
        raise RuntimeError(message)


class UnexpectedStatus(RuntimeError):
    def __init__(self, status: int, expected: int, method: str, path: str):
        super().__init__(f"Local API {method} {path} returned {status}; expected {expected}")
        self.status = status


def request(port: int, path: str, method: str = "GET", *, headers=None, data=None, status=200):
    connection = http.client.HTTPConnection(HOST, port, timeout=5)
    try:
        connection.request(method, path, json.dumps(data) if data is not None else None, {
            "Accept": "application/json", **({"Content-Type": "application/json"} if data is not None else {}),
            **(headers or {}),
        })
        response = connection.getresponse()
        body = response.read()
        if response.status != status:
            raise UnexpectedStatus(response.status, status, method, path)
        return json.loads(body), response.getheaders()
    finally:
        connection.close()


class DemoUnavailable(RuntimeError):
    """A mapped endpoint was unreachable; do not choose another site."""


class DemoCatalog:
    """Closed, script-local registry; site keys never decide the host or request path."""

    def __init__(self, coral_port: int, marigold_port: int):
        ports = (coral_port, marigold_port)
        confirm(all(type(port) is int and 1024 <= port <= 65535 for port in ports) and len(set(ports)) == 2,
                "Dedicated demo APIs must have distinct pre-bound ports")
        self._ports = MappingProxyType({"coral-demo": coral_port, "marigold-demo": marigold_port, "paused-demo": None})

    def target(self, site: str) -> int | None:
        return self._ports.get(site)

    def read(self, site: str, visit_day: date):
        port = self.target(site)
        if port is None:
            return None
        try:
            result, _ = request(port, "/api/v1/schedule/catalog?visit_day=" + visit_day.isoformat())
        except (ConnectionError, TimeoutError) as exc:
            raise DemoUnavailable(f"Mapped demo {site} is unavailable") from exc
        except UnexpectedStatus as exc:
            if exc.status != 503:
                raise
            raise DemoUnavailable(f"Mapped demo {site} returned unavailable") from exc
        return result


def login(port: int, email: str) -> dict[str, str]:
    challenge, _ = request(port, "/api/v1/auth/register", "POST", data={"channel": "email", "identifier": email},
                           status=202)
    session, headers = request(port, "/api/v1/auth/web/verify-otp", "POST", headers=ORIGIN,
                               data={"challenge_id": challenge["challenge_id"], "code": OTP})
    cookies = [value.split(";", 1)[0] for label, value in headers if label.lower() == "set-cookie"]
    confirm(len(cookies) >= 1, "Missing local test session cookie")
    return {**ORIGIN, "Cookie": "; ".join(cookies), "X-Winterfell-Session": session["session_id"]}


def seed(port: int, tag: str, suffix: str, starts: datetime) -> PublishedSlot:
    # Both dedicated databases admit the same globally unique slug and account
    # identifiers independently. Booking/service labels reveal the concrete route.
    owner = login(port, f"routing-owner-{suffix}@example.com")
    customer = login(port, f"routing-customer-{suffix}@example.com")
    tenant, _ = request(port, "/api/v1/tenants", "POST", headers=owner, status=201, data={
        "name": f"Synthetic Demo {tag.upper()}", "slug": "routing-demo", "category": "salon", "timezone": "Asia/Kolkata",
    })
    scoped = {**owner, "X-Tenant-ID": tenant["id"]}
    service, _ = request(port, "/api/v1/services", "POST", headers=scoped, status=201, data={
        "name": f"Demo {tag.upper()} consultation", "duration_min": 30, "capacity": 1,
    })
    professional, _ = request(port, "/api/v1/schedule/professionals", "POST", headers=scoped, status=201,
                              data={"name": f"Synthetic staff {tag.upper()}", "specialty": "Consultation"})
    slot, _ = request(port, "/api/v1/schedule/slots", "POST", headers=scoped, status=201, data={
        "service_id": service["id"], "professional_id": professional["id"], "starts_at": starts.isoformat(),
        "allocation": "appointment", "published": True, "buffer_min": 0,
    })
    return PublishedSlot(tenant["id"], slot["id"], owner, customer, service["id"], professional["id"], starts)


def book(port: int, published: PublishedSlot) -> Receipt:
    booking, _ = request(port, "/api/v1/schedule/bookings", "POST", status=201,
                         headers={**published.customer, "Idempotency-Key": str(uuid4())},
                         data={"slot_id": published.slot})
    return Receipt(published.tenant, published.slot, published.owner, published.customer, published.service,
                   published.professional, published.starts_at, booking["id"])


def assert_history(port: int, local: Receipt, *further: Receipt) -> None:
    tenant_rows, _ = request(port, "/api/v1/tenants", headers=local.owner)
    confirm([item["id"] for item in tenant_rows["items"]] == [local.tenant], "Owner tenant history crossed instances")
    customer, _ = request(port, "/api/v1/schedule/bookings", headers=local.customer)
    staff, _ = request(port, "/api/v1/schedule/reception-bookings",
                       headers={**local.owner, "X-Tenant-ID": local.tenant})
    expected = sorted((receipt.booking, receipt.tenant, receipt.slot, "confirmed")
                      for receipt in (local, *further))
    for history in (customer, staff):
        confirm(sorted((row["id"], row["slot"]["tenant_id"], row["slot"]["id"], row["status"]) for row in history) == expected,
                "Booking history returned data outside the local demo")
        for row in history:
            receipt = next(item for item in (local, *further) if item.booking == row["id"])
            slot = row["slot"]
            confirm(
                slot["timezone"] == "Asia/Kolkata"
                and datetime.fromisoformat(slot["starts_at"]) == receipt.starts_at
                and datetime.fromisoformat(slot["ends_at"]) == receipt.starts_at + timedelta(minutes=30),
                "Booking history changed the expected timezone or appointment time range",
            )


def pg_env(extra: dict[str, str] | None = None) -> dict[str, str]:
    return {**{key: value for key, value in os.environ.items()
               if not (key.startswith(("PG", "SMARTQUEUE_", "UVICORN_", "OTEL_")) or key == "DATABASE_URL")},
            **(extra or {})}


def run() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pg-bin", type=Path, help="Directory containing initdb and pg_ctl; defaults to PATH.")
    parser.add_argument("--pg-port", type=int, default=PG_PORT, help="Port for the fresh loopback-only cluster.")
    parser.add_argument("--offline-cluster-copy", action="store_true",
                        help="Use separate disposable clusters and rehearse a stopped Coral cluster copy.")
    opts = parser.parse_args()
    if not 1024 <= opts.pg_port <= 65535:
        parser.error("provide a loopback PostgreSQL port between 1024 and 65535")
    if os.geteuid() == 0:
        parser.error("run as an unprivileged test user")
    binaries = {name: str(opts.pg_bin.resolve() / name) if opts.pg_bin else shutil.which(name)
                for name in ("initdb", "pg_ctl")}
    if any(not path or not os.access(path, os.X_OK) for path in binaries.values()):
        parser.error("provide compatible initdb and pg_ctl")
    for key in list(os.environ):
        if key.startswith("PG"):
            os.environ.pop(key)

    def pg(binary, *args, check=True):
        subprocess.run([str(binaries[binary]), *args], env=pg_env(), check=check, timeout=45,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    with tempfile.TemporaryDirectory(prefix="wf-demo-api-", dir="/tmp") as directory, ExitStack() as cleanup:
        work = Path(directory)
        cluster = work / "cluster"
        bootstrap = "wf_routing_bootstrap"
        bootstrap_password = secrets.token_hex(24)
        def fresh_cluster(path: Path) -> None:
            password_file = work / "pw"
            fd = os.open(password_file, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, "w") as handle:
                handle.write(bootstrap_password + "\n")
            pg("initdb", "-D", str(path), "-U", bootstrap, "--auth=scram-sha-256",
               f"--pwfile={password_file}", "--no-locale", "-E", "UTF8")
            password_file.unlink()

        def stop_pg(path: Path, *, check: bool = False) -> None:
            if (path / "postmaster.pid").exists():
                pg("pg_ctl", "-D", str(path), "-w", "-m", "fast", "stop", check=check)

        def start_pg(path: Path, port: int) -> None:
            cleanup.callback(stop_pg, path)
            pg("pg_ctl", "-D", str(path), "-l", str(work / f"{path.name}.log"), "-w", "start", "-o",
               f"-h {HOST} -p {port} -k ''")

        def unused_port() -> int:
            with socket.socket() as probe:
                probe.bind((HOST, 0))
                return probe.getsockname()[1]

        fresh_cluster(cluster)
        start_pg(cluster, opts.pg_port)
        instances = [Instance.new(label) for label in ("a", "b")]
        pg_ports = [opts.pg_port, opts.pg_port]
        if opts.offline_cluster_copy:
            neighbor_cluster = work / "neighbor"
            fresh_cluster(neighbor_cluster)
            pg_ports[1] = unused_port()
            start_pg(neighbor_cluster, pg_ports[1])

        database_ports = dict(zip((item.db for item in instances), pg_ports, strict=True))

        def DB(db="postgres", user=bootstrap, password=bootstrap_password, *, pg_port=None):
            return psycopg.connect(host=HOST, port=pg_port or database_ports.get(db, opts.pg_port),
                                   dbname=db, user=user, password=password,
                                   sslmode="disable", autocommit=True, connect_timeout=4)

        def URL(db, user, password):
            return f"postgresql+psycopg://{user}:{password}@{HOST}:{database_ports.get(db, opts.pg_port)}/{db}"

        for pg_port in set(pg_ports):
            with DB(pg_port=pg_port) as admin:
                admin.execute("REVOKE CONNECT ON DATABASE postgres,template0,template1 FROM PUBLIC")
        for item in instances:
            with DB(pg_port=database_ports[item.db]) as admin:
                for role, password in ((item.owner, item.owner_password), (item.runtime, item.runtime_password)):
                    admin.execute(sql.SQL(
                        "CREATE ROLE {} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD {}"
                    ).format(sql.Identifier(role), sql.Literal(password)))
                admin.execute(sql.SQL("CREATE DATABASE {} OWNER {} TEMPLATE template0")
                              .format(sql.Identifier(item.db), sql.Identifier(item.owner)))
                admin.execute(sql.SQL("REVOKE ALL ON DATABASE {} FROM PUBLIC").format(sql.Identifier(item.db)))
                admin.execute(sql.SQL("GRANT CONNECT ON DATABASE {} TO {}")
                              .format(sql.Identifier(item.db), sql.Identifier(item.runtime)))

        def stop_api(proc: subprocess.Popen) -> None:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=8)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait(timeout=5)

        def bind_listener(port: int = 0) -> socket.socket:
            listener = cleanup.enter_context(socket.socket())
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            listener.bind((HOST, port))
            return listener

        def start_api(item: Instance, listener: socket.socket, secret: str) -> subprocess.Popen:
            port, fd = listener.getsockname()[1], listener.fileno()
            listener.listen()
            with (work / f"uvicorn-{item.tag}.log").open("ab") as log:
                proc = subprocess.Popen(
                    [sys.executable, "-m", "uvicorn", "app.main:app", "--fd", str(fd), "--no-access-log"],
                    cwd=ROOT / "backend", pass_fds=(fd,), stdout=log, stderr=log,
                    env=pg_env({
                        "DATABASE_URL": URL(item.db, item.runtime, item.runtime_password), "SMARTQUEUE_ENV": "test",
                        "SMARTQUEUE_ENABLE_MOCK_OTP": "true", "SMARTQUEUE_MOCK_OTP_CODE": OTP,
                        "SMARTQUEUE_SECRET": secret,
                    }),
                )
            cleanup.callback(stop_api, proc)
            listener.close()  # Only the owned server keeps a listening FD.
            for _ in range(60):
                confirm(proc.poll() is None, f"Demo {item.tag} local API failed to start")
                try:
                    request(port, "/readyz")
                    return proc
                except (OSError, RuntimeError, http.client.HTTPException):
                    time.sleep(0.15)
            raise RuntimeError(f"Demo {item.tag} local API did not become ready")

        listeners = [bind_listener() for _ in instances]
        ports = [listener.getsockname()[1] for listener in listeners]
        secrets_for_restart = [secrets.token_hex(32) for _ in instances]
        processes = []
        for item, listener, secret in zip(instances, listeners, secrets_for_restart, strict=True):
            migration_url = URL(item.db, item.owner, item.owner_password)
            subprocess.run([sys.executable, "-m", "alembic", "upgrade", "head"], cwd=ROOT / "backend",
                           env=pg_env({"DATABASE_URL": migration_url}), check=True, timeout=90,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            with DB(item.db, item.owner, item.owner_password) as owner:
                revision = owner.execute("SELECT version_num FROM alembic_version").fetchone()[0]
                role = sql.Identifier(item.runtime)
                owner.execute(sql.SQL("GRANT USAGE ON SCHEMA public TO {}").format(role))
                owner.execute(sql.SQL("GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO {}")
                              .format(role))
                owner.execute(sql.SQL("GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO {}").format(role))
                owner.execute(sql.SQL("REVOKE INSERT,UPDATE,DELETE ON public.alembic_version FROM {}").format(role))
            with DB(pg_port=database_ports[item.db]) as admin:
                admin.execute(sql.SQL("ALTER ROLE {} NOLOGIN").format(sql.Identifier(item.owner)))
            with DB(item.db, item.runtime, item.runtime_password) as runtime:
                provenance = runtime.execute("SELECT current_database(),current_user,rolsuper,rolcreatedb,rolcreaterole,"
                                             "rolreplication,rolbypassrls,has_schema_privilege(current_user,'public','CREATE') "
                                             "FROM pg_roles WHERE rolname=current_user").fetchone()
                confirm(provenance == (item.db, item.runtime, False, False, False, False, False, False),
                        f"Unexpected runtime provenance/capabilities for demo {item.tag}")
                confirm(runtime.execute("SELECT version_num FROM alembic_version").fetchone() == (revision,),
                        "Runtime cannot see expected migration revision")
                confirm(not runtime.execute(
                    "SELECT has_table_privilege(current_user,'public.alembic_version','UPDATE')"
                ).fetchone()[0], "Runtime can alter the migration ledger")

            processes.append(start_api(item, listener, secret))
            print(f"PASS: Demo {item.tag.upper()} ready, scoped database {item.db}, role {item.runtime}, revision {revision}")

        suffix = uuid4().hex
        starts = (datetime.now(UTC) + timedelta(days=2)).replace(hour=9, minute=15, second=0, microsecond=0)
        published = [seed(port, item.tag, suffix, starts)
                     for port, item in zip(ports, instances, strict=True)]
        dispatcher = DemoCatalog(*ports)
        for site, slot in zip(("coral-demo", "marigold-demo"), published, strict=True):
            catalog = dispatcher.read(site, starts.date())
            confirm(isinstance(catalog, list) and [(row["tenant_id"], row["id"]) for row in catalog]
                    == [(slot.tenant, slot.slot)], f"Mapped site {site} returned data outside its dedicated database")
        for site in ("paused-demo", "unknown-demo", "Coral-demo", "coral-demo "):
            confirm(dispatcher.target(site) is None and dispatcher.read(site, starts.date()) is None,
                    "Unknown, disabled, or noncanonical site unexpectedly selected a target")
        print("PASS: coral-demo and marigold-demo map to separate live public catalogs; no default route")

        result = [book(port, slot) for port, slot in zip(ports, published, strict=True)]
        confirm(len({item.tenant for item in result}) == 2 and len({item.booking for item in result}) == 2,
                "Synthetic business/booking records indistinguishable")
        for port, local in zip(ports, result, strict=True):
            assert_history(port, local)
        print("PASS: one scoped public slot and one real booking per demo; both customer and staff histories stay local")
        # Use distinct, unbooked slots as positive public evidence during the
        # outage: an empty catalog is not proof that the other site stayed scoped.
        spare_start = starts + timedelta(hours=1)
        spare_slots = []
        for port, local in zip(ports, result, strict=True):
            slot, _ = request(port, "/api/v1/schedule/slots", "POST", status=201,
                              headers={**local.owner, "X-Tenant-ID": local.tenant}, data={
                                  "professional_id": local.professional, "service_id": local.service,
                                  "starts_at": spare_start.isoformat(), "allocation": "appointment",
                                  "published": True, "buffer_min": 0,
                              })
            spare_slots.append(slot["id"])

        if opts.offline_cluster_copy:
            source, neighbor = instances
            with DB(source.db) as admin:
                source_id = admin.execute("SELECT system_identifier FROM pg_control_system()").fetchone()
                source_version = admin.execute("SHOW server_version_num").fetchone()
            with DB(neighbor.db) as admin:
                neighbor_id = admin.execute("SELECT system_identifier FROM pg_control_system()").fetchone()
            confirm(source_id != neighbor_id, "Coral and Marigold are not independent physical clusters")
            with DB(neighbor.db, neighbor.runtime, neighbor.runtime_password) as uninterrupted:
                neighbor_pid = uninterrupted.execute("SELECT pg_backend_pid()").fetchone()
                stop_api(processes[0])
                bind_listener(ports[0])  # Reserve the offline HTTP address without listening.
                stop_pg(cluster, check=True)
                confirm(not (cluster / "postmaster.pid").exists(), "Coral cluster did not shut down cleanly")
                try:
                    dispatcher.read("coral-demo", spare_start.date())
                except DemoUnavailable:
                    pass
                else:
                    raise RuntimeError("Offline Coral unexpectedly returned a public catalog")
                confirm([(row["tenant_id"], row["id"]) for row in dispatcher.read("marigold-demo", spare_start.date())]
                        == [(result[1].tenant, spare_slots[1])], "Offline Coral changed Marigold's catalog")
                during_outage = book(ports[1], replace(published[1], slot=spare_slots[1], starts_at=spare_start))
                assert_history(ports[1], result[1], during_outage)
                print("PASS: Coral cluster stopped; Marigold retained its catalog and took a new booking")

                # Synthetic PGDATA only; never copy a live cluster or accept an external source.
                recovery = work / "recovery"
                shutil.copytree(cluster, recovery, symlinks=True)
                recovery_port = unused_port()
                confirm(recovery_port != opts.pg_port, "Recovery must not reuse the stopped source port")
                start_pg(recovery, recovery_port)
                database_ports[source.db] = recovery_port
                with DB(source.db) as admin:
                    confirm(admin.execute("SELECT system_identifier FROM pg_control_system()").fetchone() == source_id
                            and admin.execute("SHOW server_version_num").fetchone() == source_version,
                            "Recovered data directory did not preserve the expected cluster identity or version")
                    confirm(admin.execute("SELECT datname FROM pg_database WHERE datname LIKE 'demo_%'").fetchall()
                            == [(source.db,)], "Recovery data directory unexpectedly contains a neighboring database")
                    confirm(admin.execute("SELECT count(*) FROM pg_roles WHERE rolname=%s", (neighbor.runtime,))
                            .fetchone() == (0,), "Recovery unexpectedly contains Marigold's runtime role")
                with DB(source.db, source.runtime, source.runtime_password) as runtime:
                    confirm(runtime.execute("SELECT current_database(),current_user").fetchone()
                            == (source.db, source.runtime), "Recovered API role lost database scope")
                    confirm(not runtime.execute(
                        "SELECT has_table_privilege(current_user,'public.alembic_version','UPDATE')"
                    ).fetchone()[0], "Recovered runtime can alter the migration ledger")
                restored_listener = bind_listener()
                restored_port = restored_listener.getsockname()[1]
                start_api(source, restored_listener, secrets_for_restart[0])
                assert_history(restored_port, result[0])
                recovered = DemoCatalog(restored_port, ports[1])
                confirm([(row["tenant_id"], row["id"]) for row in recovered.read("coral-demo", spare_start.date())]
                        == [(result[0].tenant, spare_slots[0])], "Coral spare capacity was not restored")
                confirm(not (cluster / "postmaster.pid").exists(), "Coral source unexpectedly restarted")
                confirm(uninterrupted.execute("SELECT pg_backend_pid()").fetchone() == neighbor_pid,
                        "Marigold connection was interrupted during Coral copy")
                assert_history(ports[1], result[1], during_outage)
                print("PASS: recovered Coral copy preserves private booking, spare slot and scoped runtime role")
                print("PASS: Marigold original session and both bookings survive Coral restore")
            print("Scope: clean offline same-version physical PGDATA copy, not portable logical backup or production HA.")
            return

        stop_api(processes[0])
        # Reserve the same loopback address without listening. If another
        # process claimed it, bind fails before any request can be sent to it.
        restart_listener = bind_listener(ports[0])
        try:
            dispatcher.read("coral-demo", spare_start.date())
        except DemoUnavailable:
            pass
        else:
            raise RuntimeError("Stopped coral-demo did not report explicit unavailability")
        print("PASS: stopped coral-demo reports explicit unavailability without routing to marigold-demo")

        assert_history(ports[1], result[1])
        catalog = dispatcher.read("marigold-demo", spare_start.date())
        confirm(isinstance(catalog, list) and [(row["tenant_id"], row["id"]) for row in catalog]
                == [(result[1].tenant, spare_slots[1])], "Marigold public catalog lost scope during Coral outage")
        print("PASS: marigold-demo retained its authenticated booking and its own public slot during Coral outage")

        # Book the exact scoped slot a customer was just able to discover, using
        # Marigold's ordinary web session while Coral is still stopped.
        outage_booking = book(ports[1], replace(published[1], slot=spare_slots[1], starts_at=spare_start))
        confirm(outage_booking.booking not in {receipt.booking for receipt in result},
                "Marigold's outage booking did not create a distinct receipt")
        assert_history(ports[1], result[1], outage_booking)
        confirm(dispatcher.read("marigold-demo", spare_start.date()) == [],
                "Newly booked Marigold slot is still publicly available")
        print("PASS: marigold-demo also created a booking during Coral outage; both histories contain exactly its two bookings")

        # Copy only the stopped demo's native PostgreSQL database. This tests
        # same-cluster recovery, not dump files, cluster loss, or restore from backup.
        source = instances[0]
        restore = replace(Instance.new("recovery"), owner=source.owner, owner_password=source.owner_password)
        recovery_db = sql.Identifier(restore.db)
        recovery_role = sql.Identifier(restore.runtime)
        source_runtime = sql.Identifier(source.runtime)
        copy_database = sql.SQL("CREATE DATABASE {} OWNER {} TEMPLATE {} ALLOW_CONNECTIONS false").format(
            recovery_db, sql.Identifier(restore.owner), sql.Identifier(source.db),
        )
        # A stopped API does not prove all source sessions are gone. Confirm
        # PostgreSQL refuses the rehearsal snapshot while another source
        # connection remains open, without touching either active session.
        with DB() as admin, DB(source.db, source.runtime, source.runtime_password) as source_session, DB(
            instances[1].db, instances[1].runtime, instances[1].runtime_password,
        ) as neighbor_session:
            source_pid = source_session.info.backend_pid
            neighbor_pid = neighbor_session.info.backend_pid
            try:
                admin.execute(copy_database)
            except psycopg.errors.ObjectInUse:
                pass
            else:
                raise RuntimeError("Expected a busy source to prevent the recovery snapshot")
            confirm(admin.execute("SELECT 1 FROM pg_database WHERE datname = %s", (restore.db,)).fetchone() is None,
                    "Failed snapshot left a recovery database behind")
            for session, pid in ((source_session, source_pid), (neighbor_session, neighbor_pid)):
                confirm(session.execute("SELECT pg_backend_pid()").fetchone() == (pid,),
                        "Refused snapshot interrupted an existing session")
            assert_history(ports[1], result[1], outage_booking)
            print("PASS: busy Coral source refused snapshot without creating a recovery DB or interrupting Marigold")

        with DB() as admin:
            admin.execute(sql.SQL(
                "CREATE ROLE {} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD {}"
            ).format(recovery_role, sql.Literal(restore.runtime_password)))
            admin.execute(copy_database)
            admin.execute(sql.SQL("REVOKE ALL ON DATABASE {} FROM PUBLIC").format(recovery_db))
            admin.execute(sql.SQL("GRANT CONNECT ON DATABASE {} TO {}").format(recovery_db, recovery_role))
            admin.execute(sql.SQL("ALTER DATABASE {} ALLOW_CONNECTIONS true").format(recovery_db))
        with DB(restore.db) as admin:
            admin.execute(sql.SQL("REVOKE ALL ON SCHEMA public FROM {}").format(source_runtime))
            for kind in (sql.SQL("TABLES"), sql.SQL("SEQUENCES")):
                admin.execute(sql.SQL("REVOKE ALL ON ALL {} IN SCHEMA public FROM {}").format(kind, source_runtime))
            admin.execute(sql.SQL("GRANT USAGE ON SCHEMA public TO {}").format(recovery_role))
            admin.execute(sql.SQL("GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO {}")
                          .format(recovery_role))
            admin.execute(sql.SQL("GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO {}").format(recovery_role))
            admin.execute(sql.SQL("REVOKE INSERT,UPDATE,DELETE ON public.alembic_version FROM {}").format(recovery_role))
            for role, db in ((restore.runtime, source.db), (restore.runtime, instances[1].db),
                             (source.runtime, restore.db), (instances[1].runtime, restore.db)):
                confirm(not admin.execute("SELECT has_database_privilege(%s,%s,'CONNECT')", (role, db))
                        .fetchone()[0], "Recovery and live-demo runtime database grants overlap")
        with DB(restore.db, restore.runtime, restore.runtime_password) as runtime:
            confirm(runtime.execute("SELECT current_database(), current_user").fetchone()
                    == (restore.db, restore.runtime), "Unexpected recovery database provenance")
            confirm(runtime.execute("SELECT version_num FROM alembic_version").fetchone() == (revision,),
                    "Recovery migration ledger differs")
            recovery_privileges = runtime.execute(
                "SELECT has_schema_privilege(current_user,'public','CREATE'), "
                "has_table_privilege(current_user,'public.alembic_version','UPDATE')"
            ).fetchone()
            confirm(recovery_privileges == (False, False), "Recovery role can change schema or migration ledger")

        recovery_listener = bind_listener()
        recovery_port = recovery_listener.getsockname()[1]
        start_api(restore, recovery_listener, secrets_for_restart[0])
        assert_history(recovery_port, result[0])
        recovered_catalog, _ = request(recovery_port, "/api/v1/schedule/catalog?visit_day=" + spare_start.date().isoformat())
        confirm([(row["tenant_id"], row["id"]) for row in recovered_catalog]
                == [(result[0].tenant, spare_slots[0])], "Recovery catalog does not match Coral's exact spare slot")
        recovered_booking = book(recovery_port, replace(published[0], slot=spare_slots[0], starts_at=spare_start))
        assert_history(recovery_port, result[0], recovered_booking)
        print("PASS: Coral-only recovery snapshot served the exact booking, appointment times and spare slot under a separate runtime")

        coral_api = start_api(instances[0], restart_listener, secrets_for_restart[0])
        assert_history(ports[0], result[0])
        catalog = dispatcher.read("coral-demo", spare_start.date())
        confirm(isinstance(catalog, list) and [(row["tenant_id"], row["id"]) for row in catalog]
                == [(result[0].tenant, spare_slots[0])], "Restarted Coral public catalog lost its original scope")
        assert_history(ports[1], result[1], outage_booking)
        print("PASS: Coral restarted with its original booking and public slot; Marigold kept both bookings")
        print("PASS: a new recovery-only booking did not change Coral or Marigold")

        # Exercise the same copied slot on both sides after the restart.
        # A read-only restore could accidentally point at the source and look
        # correct; the two committed receipts must now diverge and stay local.
        original_booking = book(ports[0], replace(published[0], slot=spare_slots[0], starts_at=spare_start))
        confirm(original_booking.booking != recovered_booking.booking,
                "The source and recovery writes returned the same booking")
        assert_history(ports[0], result[0], original_booking)
        assert_history(recovery_port, result[0], recovered_booking)
        assert_history(ports[1], result[1], outage_booking)
        print("PASS: original and recovery independently booked the same copied Coral slot; Marigold stayed unchanged")
        # A different failure boundary: keep HTTP alive but remove only Coral's
        # PostgreSQL connectivity, including existing pooled connections.
        db_outage_start = spare_start + timedelta(hours=1)
        outage_slots = []
        for port, local in zip(ports, result, strict=True):
            slot, _ = request(port, "/api/v1/schedule/slots", "POST", status=201,
                              headers={**local.owner, "X-Tenant-ID": local.tenant}, data={
                                  "professional_id": local.professional, "service_id": local.service,
                                  "starts_at": db_outage_start.isoformat(), "allocation": "appointment",
                                  "published": True, "buffer_min": 0,
                              })
            outage_slots.append(slot["id"])

        coral_db = sql.Identifier(source.db)
        with DB() as admin, DB(instances[1].db, instances[1].runtime, instances[1].runtime_password) as neighbor:
            neighbor_pid = neighbor.execute("SELECT pg_backend_pid()").fetchone()
            admin.execute(sql.SQL("ALTER DATABASE {} ALLOW_CONNECTIONS false").format(coral_db))
            try:
                evicted = admin.execute(
                    "SELECT pg_terminate_backend(pid, 2000) FROM pg_stat_activity WHERE datname = %s",
                    (source.db,),
                ).fetchall()
                confirm(bool(evicted) and all(row == (True,) for row in evicted),
                        "Expected live Coral connections to be evicted")
                confirm(request(ports[0], "/healthz")[0] == {"status": "ok"},
                        "Coral HTTP process lost liveness during its database outage")
                failed_ready, _ = request(ports[0], "/readyz", status=503)
                confirm(failed_ready["code"] == "DATABASE_UNAVAILABLE",
                        "Coral readiness did not report database unavailability")
                try:
                    dispatcher.read("coral-demo", db_outage_start.date())
                except DemoUnavailable as exc:
                    confirm(isinstance(exc.__cause__, UnexpectedStatus) and exc.__cause__.status == 503,
                            "Coral lost its HTTP route instead of reporting a database outage")
                else:
                    raise RuntimeError("Coral database outage returned catalog data")

                marigold_catalog = dispatcher.read("marigold-demo", db_outage_start.date())
                confirm([(row["tenant_id"], row["id"]) for row in marigold_catalog]
                        == [(result[1].tenant, outage_slots[1])],
                        "Marigold lost its own public slot during Coral database outage")
                db_outage_booking = book(ports[1], replace(published[1], slot=outage_slots[1], starts_at=db_outage_start))
                assert_history(ports[1], result[1], outage_booking, db_outage_booking)
                confirm(neighbor.execute("SELECT pg_backend_pid()").fetchone() == neighbor_pid,
                        "Marigold did not retain its pre-existing PostgreSQL connection")
            finally:
                admin.execute(sql.SQL("ALTER DATABASE {} ALLOW_CONNECTIONS true").format(coral_db))

        confirm(coral_api.poll() is None and request(ports[0], "/readyz")[0] == {"status": "ready"},
                "Coral did not regain database readiness without an HTTP restart")
        assert_history(ports[0], result[0], original_booking)
        confirm([(row["tenant_id"], row["id"]) for row in dispatcher.read("coral-demo", db_outage_start.date())]
                == [(result[0].tenant, outage_slots[0])], "Coral did not recover its own spare slot")
        assert_history(ports[1], result[1], outage_booking, db_outage_booking)
        print("PASS: Coral database unavailable but HTTP alive; Marigold retained its connection and booked")
        print("PASS: Coral regained readiness, exact history and its spare slot without restarting HTTP")
        print("Scope: local single-database outage and same-cluster snapshot only; production routing, failover "
              "and portable backups not verified.")


if __name__ == "__main__":
    run()
