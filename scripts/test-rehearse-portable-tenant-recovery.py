"""Validate launcher guards with synthetic executables, never a database."""

import os
from pathlib import Path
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

    def test_successful_synthetic_preflight_calls_only_versions_not_database_tools(self):
        result = self.invoke("--preflight-only")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertCountEqual(self.activity(), [f"{name} --version" for name in TOOLS])


if __name__ == "__main__":
    unittest.main()
