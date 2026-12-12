"""Exercise the offline CLI with synthetic tool responses, never with a database."""

import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).with_name("check-logical-recovery-tools.py")
TOOLS = ("pg_dump", "pg_restore", "psql")


@unittest.skipUnless(os.name == "posix", "synthetic executable fixtures require POSIX")
class RecoveryToolsTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.bin_dir = Path(directory.name)

    def tool(self, name, action=None):
        if action is None:
            action = f"printf '%s\\n' '{name} (PostgreSQL) 17.12 (test package)'"
        path = self.bin_dir / name
        path.write_text(
            '#!/bin/sh\n'
            '[ "$#" = 1 ] && [ "$1" = "--version" ] || exit 20\n'
            '[ "${PGPASSWORD+x}" != x ] && [ "${PGHOST+x}" != x ] || exit 21\n'
            f'{action}\n',
            encoding="ascii",
        )
        path.chmod(0o700)

    def invoke(self, *, ambient_path=None, stdin=None, expected_version=None):
        args = [sys.executable, str(SCRIPT), "--expected-major", "17", "--pg-bin", str(self.bin_dir)]
        if expected_version is not None:
            args.extend(["--expected-version", expected_version])
        return subprocess.run(
            args,
            input=stdin,
            capture_output=True,
            text=True,
            env=dict(os.environ, PGPASSWORD="synthetic", PGHOST="fixture", PATH=ambient_path or os.defpath),
            check=False,
            timeout=15,
        )

    def test_all_matching_only_checks_versions(self):
        for name in TOOLS:
            self.tool(name)
        result = self.invoke()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("pg_restore 17.12", result.stdout)
        self.assertIn("Backup and restore were not run.", result.stdout)

    def test_exact_version_option_reproduces_a_recorded_toolchain(self):
        for name in TOOLS:
            self.tool(name)
        self.assertEqual(self.invoke(expected_version="17.12").returncode, 0)
        self.tool("pg_restore", "echo 'pg_restore (PostgreSQL) 17.11'")
        self.assertEqual(self.invoke().returncode, 0)
        result = self.invoke(expected_version="17.12")
        self.assertEqual(result.returncode, 1)
        self.assertIn("pg_restore: expected version 17.12, got 17.11", result.stderr)
        self.assertIn("incomplete set", result.stderr)
        self.assertEqual(result.stdout, "")

    def test_exact_version_must_agree_with_major_before_any_probe(self):
        self.tool("pg_dump", "exit 22")
        for version in ("18.2", "17", "17.12beta1"):
            with self.subTest(version=version):
                result = self.invoke(expected_version=version)
                self.assertEqual(result.returncode, 2)
                self.assertIn("must be major.minor and agree", result.stderr)
                self.assertNotIn("version check failed", result.stderr)

    def test_tool_cannot_read_callers_stdin(self):
        self.tool("pg_dump", "if IFS= read -r line; then exit 22; fi; "
                  "echo 'pg_dump (PostgreSQL) 17.12'")
        self.tool("pg_restore")
        self.tool("psql")
        result = self.invoke(stdin="synthetic caller input\n")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("pg_dump 17.12", result.stdout)

    def test_explicit_client_directory_is_not_split_as_a_search_path(self):
        self.bin_dir /= f"postgres{os.pathsep}17"
        self.bin_dir.mkdir()
        for name in TOOLS:
            self.tool(name)
        result = self.invoke()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("pg_restore 17.12", result.stdout)

    def test_missing_or_invalid_client_directory_is_reported_directly(self):
        self.bin_dir /= "tool-directory"
        for is_file in (False, True):
            with self.subTest(is_file=is_file):
                if is_file:
                    self.bin_dir.touch()
                result = self.invoke()
                self.assertEqual(result.returncode, 1)
                self.assertIn("--pg-bin is not an available directory", result.stderr)
                self.assertIn("no database was opened", result.stderr)
                self.assertNotIn("missing executable", result.stderr)

    def test_missing_executable_does_not_fall_back_to_path(self):
        self.tool("pg_dump")
        self.tool("psql")
        with tempfile.TemporaryDirectory() as other:
            path = Path(other) / "pg_restore"
            path.write_text("#!/bin/sh\necho 'pg_restore (PostgreSQL) 17.12'\n", encoding="ascii")
            path.chmod(0o700)
            result = self.invoke(ambient_path=other)
        self.assertEqual(result.returncode, 1)
        self.assertIn("pg_restore: missing executable", result.stderr)
        self.assertEqual(result.stdout, "")
        self.assertIn("Matching client versions found (incomplete set): pg_dump 17.12, psql 17.12",
                      result.stderr)
        self.assertIn("prerequisites not met; no database was opened.", result.stderr)

    def test_timeout_is_not_reported_as_missing_or_echoed(self):
        checker = runpy.run_path(str(SCRIPT))["check_tools"]
        self.tool("pg_dump")
        expired = subprocess.TimeoutExpired(["fixture"], 5, output=b"synthetic diagnostic")
        with patch("subprocess.run", side_effect=expired):
            versions, failures = checker(self.bin_dir, 17)
        self.assertEqual(versions, {})
        self.assertEqual(failures, ["pg_dump: version check timed out",
                                    "pg_restore: missing executable", "psql: missing executable"])

    def test_valid_version_text_is_rejected_with_diagnostics_or_trailing_lines(self):
        self.tool("pg_dump", "echo 'pg_dump (PostgreSQL) 17.12'; echo 'fixture private stderr' >&2")
        self.tool("pg_restore", "printf '%s\\n' 'pg_restore (PostgreSQL) 17.12' 'fixture private stdout'")
        self.tool("psql", "echo 'pg_dump (PostgreSQL) 17.12'")
        result = self.invoke()
        self.assertEqual(result.returncode, 1)
        for tool in TOOLS:
            self.assertIn(f"{tool}: unrecognized PostgreSQL version output", result.stderr)
        self.assertNotIn("fixture private", result.stderr)
        self.assertEqual(result.stdout, "")

    def test_ambient_service_and_database_options_are_not_passed_even_for_success(self):
        for name in TOOLS:
            self.tool(name, '[ -z "${PGSERVICE+x}${PGSERVICEFILE+x}${PGOPTIONS+x}${DATABASE_URL+x}" ] '
                      f"|| exit 22; echo '{name} (PostgreSQL) 17.12'")
        with patch.dict(os.environ, {
            "PGSERVICE": "fixture-service",
            "PGSERVICEFILE": "/not-a-real-service-file",
            "PGOPTIONS": "fixture-client-option",
            "DATABASE_URL": "postgresql://not-a-real-host/shared",
        }):
            result = self.invoke()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("Backup and restore were not run.", result.stdout)

    def test_reports_mismatch_and_unrecognized_output_without_echoing_raw_data(self):
        self.tool("pg_dump", "echo 'pg_dump (PostgreSQL) 16.9'")
        self.tool("pg_restore", "echo 'synthetic diagnostic'")
        self.tool("psql", "exit 2")
        result = self.invoke()
        self.assertEqual(result.returncode, 1)
        self.assertIn("pg_dump: expected major 17, got 16.9", result.stderr)
        self.assertIn("pg_restore: unrecognized PostgreSQL version output", result.stderr)
        self.assertIn("psql: version check failed", result.stderr)
        self.assertNotIn("synthetic diagnostic", result.stderr)


if __name__ == "__main__":
    unittest.main()
