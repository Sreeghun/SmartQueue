"""Validate launcher guards with synthetic executables, never a database."""

import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).with_name("rehearse-portable-tenant-recovery.sh")
BASH = shutil.which("bash")
TOOLS = {"pg_dump", "pg_restore", "psql", "postgres", "initdb", "pg_ctl"}


@unittest.skipUnless(BASH and os.name == "posix", "launcher requires POSIX shell tools")
class RecoveryLauncherGuardTest(unittest.TestCase):
    def setUp(self):
        workspace = tempfile.TemporaryDirectory()
        self.addCleanup(workspace.cleanup)
        self.workspace = Path(workspace.name)
        self.pg_bin = self.workspace / "trusted fixture bin"
        self.pg_bin.mkdir(mode=0o700)
        self.marker = self.workspace / "tool-activity"
        self.sentinel = self.workspace / "existing-state"
        self.sentinel.write_text("KEEP\n", encoding="ascii")
        for name in TOOLS:
            path = self.pg_bin / name
            path.write_text(
                '#!/bin/sh\n'
                f'printf "%s %s\\n" "{name}" "$*" >> "{self.marker}"\n'
                '[ "$#" = 1 ] && [ "$1" = "--version" ] || exit 98\n'
                f'echo "{name} (PostgreSQL) 17.12"\n',
                encoding="ascii",
            )
            path.chmod(0o700)

    def invoke(self, mode=None, *, pg_bin=None, python=None, env=None, extra=()):
        args = [BASH, str(SCRIPT)]
        if mode is not None:
            args.append(mode)
        args += [str(self.pg_bin if pg_bin is None else pg_bin),
                 str(Path(sys.executable).resolve() if python is None else python), *extra]
        # Starting from a small environment prevents real ambient PG settings
        # from entering the test, including in the successful stub preflight.
        environment = {"PATH": os.defpath, "HOME": str(self.workspace), "LC_ALL": "C"} | (env or {})
        result = subprocess.run(args, cwd=self.workspace, env=environment, capture_output=True,
                                stdin=subprocess.DEVNULL, text=True, check=False, timeout=15)
        self.assertEqual(self.sentinel.read_text(encoding="ascii"), "KEEP\n")
        return result

    def activity(self):
        return self.marker.read_text(encoding="ascii").splitlines() if self.marker.exists() else []

    def assert_refused_before_tools(self, result):
        self.assertNotEqual(result.returncode, 0, result.stdout)
        self.assertEqual(self.activity(), [])

    def test_absent_or_unknown_opt_in_refuses_before_executing_tools(self):
        for mode in (None, "--run", "--yes"):
            with self.subTest(mode=mode):
                self.assert_refused_before_tools(self.invoke(mode))

    def test_missing_relative_or_non_directory_client_path_refuses_before_tools(self):
        for bad in ("trusted fixture bin", self.workspace / "missing", self.sentinel):
            with self.subTest(client_path=bad):
                self.assert_refused_before_tools(self.invoke("--run-disposable", pg_bin=bad))

    def test_ambient_dsn_or_connection_options_stop_before_tools_and_are_not_echoed(self):
        envs = [
            {"DATABASE_URL": "postgresql://guard:fixture-private@localhost/shared_dev"},
            {"TEST_DATABASE_URL": "postgresql://guard:fixture-private@localhost/disposable"},
            {"WINTERFELL_PORTABLE_NEIGHBOR_URL": "postgresql://guard:fixture-private@not-loopback/shared_dev"},
            {"SMARTQUEUE_ENV": "production"},
            {"PGHOST": "fixture-private.invalid"},
            {"PGSERVICE": "fixture-private-service"},
        ]
        for mode in ("--preflight-only", "--run-disposable"):
            for overrides in envs:
                with self.subTest(mode=mode, variable=next(iter(overrides))):
                    result = self.invoke(mode, env=overrides)
                    self.assert_refused_before_tools(result)
                    self.assertNotIn("fixture-private", result.stdout + result.stderr)

    def test_positional_shared_dsn_is_not_a_supported_target(self):
        result = self.invoke("--run-disposable", extra=("postgresql://guard:fixture-private@localhost/shared_dev",))
        self.assert_refused_before_tools(result)
        self.assertNotIn("fixture-private", result.stdout + result.stderr)

    def test_exact_preflight_matches_all_client_and_server_versions(self):
        result = self.invoke("--preflight-only", extra=("--expected-version", "17.12"))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("Exact PostgreSQL client and server versions: 17.12.", result.stdout)
        self.assertCountEqual(self.activity(), [f"{name} --version" for name in TOOLS])

    def test_exact_mode_refuses_either_client_or_server_minor_drift(self):
        for name in ("pg_restore", "pg_ctl"):
            with self.subTest(name=name):
                tool = self.pg_bin / name
                original = tool.read_text(encoding="ascii")
                try:
                    tool.write_text(original.replace("17.12", "17.11"), encoding="ascii")
                    result = self.invoke("--run-disposable", extra=(str(self.pg_bin), "--expected-version", "17.12"))
                    self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
                    self.assertIn(f"{name}: expected version 17.12, got 17.11", result.stderr)
                    self.assertTrue(all(line.endswith(" --version") for line in self.activity()))
                    self.assertNotIn("recovery passed", result.stdout)
                finally:
                    tool.write_text(original, encoding="ascii")
                    self.marker.unlink(missing_ok=True)

    def test_invalid_exact_version_refuses_before_tools(self):
        for value in ("18.1", "17.12beta", "17"):
            with self.subTest(value=value):
                self.assert_refused_before_tools(self.invoke("--preflight-only", extra=("--expected-version", value)))

    def split_server_tools(self):
        server = self.workspace / "trusted server fixture"
        server.mkdir(mode=0o700)
        for name in ("postgres", "initdb", "pg_ctl"):
            (self.pg_bin / name).rename(server / name)
        return server

    def test_exact_preflight_combines_separately_verified_client_and_server_directories(self):
        server = self.split_server_tools()
        report = self.invoke("--preflight-only", extra=(str(server), "--expected-version", "17.12"))
        self.assertEqual(report.returncode, 0, report.stderr)
        self.assertIn("Exact PostgreSQL client and server versions: 17.12.", report.stdout)
        self.assertIn("No database was opened.", report.stdout)
        self.assertCountEqual(self.activity(), [f"{name} --version" for name in TOOLS])

    def test_split_preflight_never_substitutes_a_missing_server_tool_from_client_directory(self):
        server = self.split_server_tools()
        # A correctly versioned binary in the *other* approved directory does
        # not satisfy the requested server distribution.
        (server / "initdb").rename(self.pg_bin / "initdb")
        result = self.invoke("--run-disposable", extra=(str(server), "--expected-version", "17.12"))
        self.assertEqual(result.returncode, 1)
        self.assertIn("initdb: missing executable; no database was opened.", result.stderr)
        self.assertNotIn("Exact PostgreSQL client and server versions", result.stdout)
        self.assertNotIn("recovery passed", result.stdout)
        self.assertCountEqual(self.activity(), [f"{name} --version" for name in (
            "pg_dump", "pg_restore", "psql", "postgres",
        )])

    def test_server_version_timeout_stops_before_initializing_any_database(self):
        postgres = self.pg_bin / "postgres"
        postgres.write_text(
            '#!/bin/sh\n'
            '[ "$1" = "--version" ] || exit 98\n'
            f'echo "postgres --version" >> {shlex.quote(str(self.marker))}\n'
            'exec sleep 30\n',
            encoding="ascii",
        )
        result = self.invoke("--run-disposable", extra=("--expected-version", "17.12"))
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn("postgres: version check timed out; no database was opened.", result.stderr)
        self.assertNotIn("server-tool checks passed", result.stdout)
        self.assertNotIn("recovery passed", result.stdout)
        self.assertCountEqual(self.activity(), [
            "pg_dump --version", "pg_restore --version", "psql --version", "postgres --version",
        ])

    def test_successful_synthetic_preflight_calls_only_versions_not_database_tools(self):
        result = self.invoke("--preflight-only")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertCountEqual(self.activity(), [f"{name} --version" for name in TOOLS])


    def no_socket_python(self):
        # Substitute only the ephemeral-port helper; tests bind no sockets.
        interpreter = self.workspace / "no-socket-python"
        interpreter.write_text(
            '#!/bin/sh\n'
            'if [ "$#" = 1 ] && [ "$1" = "-" ]; then\n'
            '  cat >/dev/null; printf "%s\\n" "55101 55102 55103"; exit 0\n'
            'fi\n'
            f'exec {shlex.quote(sys.executable)} "$@"\n',
            encoding="ascii",
        )
        interpreter.chmod(0o700)
        return interpreter

    @unittest.skipIf(getattr(os, "getuid", lambda: 0)() == 0, "disposable drill itself refuses a root operator")
    def test_failed_fresh_cluster_never_claims_restore_or_leaves_partial_state(self):
        interpreter = self.no_socket_python()
        partial = self.workspace / "partial-data-dir"
        initdb = self.pg_bin / "initdb"
        initdb.write_text(
            '#!/bin/sh\n'
            'if [ "$#" = 1 ] && [ "$1" = "--version" ]; then\n'
            f'  echo "initdb --version" >> {shlex.quote(str(self.marker))}\n'
            '  echo "initdb (PostgreSQL) 17.12"; exit 0\n'
            'fi\n'
            '[ "$1" = "-D" ] || exit 98\n'
            f'echo "initdb local initialization" >> {shlex.quote(str(self.marker))}\n'
            f'printf "%s\\n" "$2" > {shlex.quote(str(partial))}\n'
            'mkdir -p -- "$2" || exit 98\n'
            'echo "fixture-private-operator-detail" >&2; exit 42\n',
            encoding="ascii",
        )

        result = self.invoke("--run-disposable", python=interpreter)
        self.assertEqual(result.returncode, 42, result.stdout + result.stderr)
        self.assertIn("stopped at: fresh source cluster. No recovery success claimed", result.stderr)
        self.assertNotIn("passed:", result.stdout)
        self.assertNotIn("Archive SHA-256", result.stdout)
        self.assertNotIn("fixture-private-operator-detail", result.stdout + result.stderr)
        path = Path(partial.read_text(encoding="ascii").strip())
        self.assertEqual(path.parts[:2], ("/", "tmp"))
        self.assertRegex(path.parent.parent.name, r"^wf-portable\.[A-Za-z0-9]{8}$")
        self.assertFalse(path.parent.parent.exists(), "partial rehearsal workspace was retained")
        self.assertCountEqual(self.activity(), [f"{name} --version" for name in TOOLS] + [
            "initdb local initialization",
        ])


    def simulate_start_timeout(self, *, immediate_stop):
        cluster_path = self.workspace / "synthetic-data-path"
        initdb = self.pg_bin / "initdb"
        initdb.write_text(
            '#!/bin/sh\n'
            'if [ "$1" = "--version" ]; then echo "initdb (PostgreSQL) 17.12"; exit 0; fi\n'
            '[ "$1" = "-D" ] && mkdir -p -- "$2" || exit 98\n'
            f'printf "%s\\n" "$2" > {shlex.quote(str(cluster_path))}\n',
            encoding="ascii",
        )
        pg_ctl = self.pg_bin / "pg_ctl"
        final_stop = (
            'echo "immediate stop succeeded" >> "$note"; rm "$pidfile"'
            if immediate_stop else 'echo "immediate stop failed" >> "$note"; exit 3'
        )
        pg_ctl.write_text(
            '#!/bin/sh\n'
            'if [ "$1" = "--version" ]; then echo "pg_ctl (PostgreSQL) 17.12"; exit 0; fi\n'
            '[ "$1" = "-D" ] || exit 98\n'
            'pidfile="$2/postmaster.pid"\n'
            f'note={shlex.quote(str(self.marker))}\n'
            'case "$*" in\n'
            '  *" start") echo "simulated startup timeout" >> "$note"; touch "$pidfile"; '
            'scratch="$(dirname "$(dirname "$2")")"; '
            'touch "$scratch/tenant.dump" "$scratch/source-schema.dump" "$scratch/archive.toc" '
            '"$scratch/fixture.json" "$scratch/source/password"; exit 42;;\n'
            '  *" -m fast stop") [ -f "$pidfile" ] || exit 98; echo "fast stop failed" >> "$note"; exit 1;;\n'
            f'  *" -m immediate stop") [ -f "$pidfile" ] || exit 98; {final_stop};;\n'
            '  *) exit 98;;\n'
            'esac\n',
            encoding="ascii",
        )

        result = self.invoke("--run-disposable", python=self.no_socket_python())
        self.assertEqual(result.returncode, 42, result.stdout + result.stderr)
        self.assertIn("stopped at: fresh source cluster. No recovery success claimed", result.stderr)
        path = Path(cluster_path.read_text(encoding="ascii").strip())
        self.assertRegex(path.parent.parent.name, r"^wf-portable\.[A-Za-z0-9]{8}$")
        self.assertNotIn("psql ", "\n".join(self.activity()[3:]))
        return result, path

    @unittest.skipIf(getattr(os, "getuid", lambda: 0)() == 0, "disposable drill itself refuses a root operator")
    def test_start_timeout_stops_own_cluster_before_removing_workspace(self):
        result, path = self.simulate_start_timeout(immediate_stop=True)
        self.assertNotIn("cleanup did not finish", result.stderr)
        self.assertNotIn("Archive SHA-256", result.stdout)
        self.assertNotIn("recovery passed:", result.stdout)
        self.assertEqual(self.activity()[-3:], [
            "simulated startup timeout", "fast stop failed", "immediate stop succeeded",
        ])
        self.assertFalse(path.parent.parent.exists())

    @unittest.skipIf(getattr(os, "getuid", lambda: 0)() == 0, "disposable drill itself refuses a root operator")
    def test_unconfirmed_stop_preserves_cluster_but_not_recovery_evidence_files(self):
        result, path = self.simulate_start_timeout(immediate_stop=False)
        workspace = path.parent.parent
        # The PID marker is inert and belongs only to this stubbed test; no
        # process was started, so the test may remove its files afterward.
        self.addCleanup(shutil.rmtree, workspace, True)
        self.assertIn("cleanup did not finish. No recovery success claimed.", result.stderr)
        self.assertNotIn("Archive SHA-256", result.stdout)
        self.assertNotIn("recovery passed:", result.stdout)
        self.assertEqual(self.activity()[-3:], [
            "simulated startup timeout", "fast stop failed", "immediate stop failed",
        ])
        self.assertTrue((path / "postmaster.pid").is_file())
        for name in ("tenant.dump", "source-schema.dump", "archive.toc", "fixture.json", "source/password"):
            with self.subTest(name=name):
                self.assertFalse((workspace / name).exists())


if __name__ == "__main__":
    unittest.main()
