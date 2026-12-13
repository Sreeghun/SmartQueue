"""Version and startup barriers using a scanner stub that handles --version only."""

import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).with_name("rehearse-local-media-scanner.sh")


@unittest.skipUnless(os.name == "posix" and shutil.which("bash") and Path("/usr/bin/timeout").is_file(),
                     "scanner rehearsal requires Bash and GNU timeout")
class ScannerPreflightTest(unittest.TestCase):
    def invoke(self, mode, *extra, version="1.4.6"):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            stub = root / "clamd"
            log = root / "invocations"
            stub.write_text(
                "#!/bin/sh\n"
                f'printf "%s\\n" "$*" >> {shlex.quote(str(log))}\n'
                '[ "$1" = --version ] && [ "$2" = --config-file=/dev/null ] || exit 99\n'
                f"echo {shlex.quote('ClamAV ' + version)}\n",
                encoding="ascii",
            )
            stub.chmod(0o700)
            result = subprocess.run(
                ["bash", str(SCRIPT), mode, str(stub), str(Path(sys.executable).absolute()),
                 *(str(root) if part == "{library_dir}" else part for part in extra)],
                env={"PATH": os.defpath, "HOME": str(root), "LC_ALL": "C"}, check=False,
                capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=10,
            )
            commands = log.read_text().splitlines() if log.exists() else []
            return result, commands

    def test_existing_preflight_and_exact_version_only_run_version_command(self):
        for extra in ((), ("--expected-version", "1.4.6"),
                      ("{library_dir}", "--expected-version", "1.4.6")):
            with self.subTest(extra=extra):
                result, commands = self.invoke("--preflight-only", *extra)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn("ClamAV 1.4.6 preflight passed. No scanner started.", result.stdout)
                self.assertEqual(commands, ["--version --config-file=/dev/null"])

    def test_recorded_version_drift_stops_disposable_run_before_start(self):
        result, commands = self.invoke("--run-disposable", "--expected-version", "1.4.6", version="1.4.7")
        self.assertEqual(result.returncode, 1)
        self.assertIn("Expected ClamAV 1.4.6, got 1.4.7; no scanner started.", result.stderr)
        self.assertEqual(result.stdout, "")
        self.assertEqual(commands, ["--version --config-file=/dev/null"])

    def test_invalid_expected_versions_do_not_run_tool(self):
        for version in ("1.4", "1.4.6beta", "2.0.0"):
            with self.subTest(version=version):
                result, commands = self.invoke("--run-disposable", "--expected-version", version)
                self.assertEqual(result.returncode, 2)
                self.assertEqual(commands, [])


if __name__ == "__main__":
    unittest.main()
