"""Offline launcher checks; the pytest invocations are captured, never run."""

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("verify-phase1-opt-in-local.sh")
WAITLIST = "postgresql+psycopg://127.0.0.1:55566/smartqueue_test"
MFA = "postgresql+psycopg://127.0.0.1:55463/winterfell_privileged_mfa_test"


class Phase1OptInLauncherTest(unittest.TestCase):
    def run_launcher(self, waitlist=WAITLIST, mfa=MFA):
        with tempfile.TemporaryDirectory() as directory:
            shim = Path(directory) / "python-shim"
            log = Path(directory) / "test-invocations.jsonl"
            shim.write_text(
                "#!/bin/sh\n"
                'if [ "$1" = "-" ]; then exec "$FIXTURE_PYTHON" -; fi\n'
                'exec "$FIXTURE_PYTHON" -c "import json, os, sys; '
                'print(json.dumps([os.getenv(\'SMARTQUEUE_TEST_WAITLIST_LIFESPAN\'), '
                'sys.argv[1:]]))" "$@" >> "$FIXTURE_LOG"\n',
                encoding="utf-8",
            )
            shim.chmod(0o700)
            env = os.environ.copy()
            env.pop("SMARTQUEUE_TEST_WAITLIST_LIFESPAN", None)
            env.update(
                WINTERFELL_BACKEND_PYTHON=str(shim),
                FIXTURE_PYTHON=sys.executable,
                FIXTURE_LOG=str(log),
                TEST_DATABASE_URL=waitlist,
                MFA_TEST_DATABASE_URL=mfa,
            )
            result = subprocess.run(
                ["bash", str(SCRIPT)], env=env, capture_output=True, text=True,
                check=False, timeout=15,
            )
            calls = [json.loads(line) for line in log.read_text().splitlines()] if log.exists() else []
            return result, calls

    def test_invalid_urls_report_the_setting_without_calling_pytest(self):
        bad = "synthetic-mistyped-port"
        for waitlist, mfa, name in (
            (WAITLIST.replace("55566", bad), MFA, "TEST_DATABASE_URL"),
            (WAITLIST, "not a PostgreSQL URL", "MFA_TEST_DATABASE_URL"),
            (WAITLIST.replace("55566", "65536"), MFA, "TEST_DATABASE_URL"),
            (WAITLIST.replace("55566", "0"), MFA, "TEST_DATABASE_URL"),
        ):
            with self.subTest(setting=name, waitlist=waitlist, mfa=mfa):
                result, calls = self.run_launcher(waitlist, mfa)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(f"in {name}.", result.stderr)
                self.assertNotIn("Traceback", result.stderr)
                self.assertNotIn(bad, result.stderr)
                self.assertEqual(calls, [])

    def test_valid_isolated_pair_enables_lifespan_only_for_waitlist(self):
        result, calls = self.run_launcher()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(len(calls), 2)
        self.assertEqual(calls[0][0], None)
        self.assertIn("tests/test_privileged_mfa_postgres.py", calls[0][1])
        self.assertEqual(calls[1], ["1", ["-m", "pytest", "-q", "tests/test_waitlist_reoffer_lifespan.py"]])


if __name__ == "__main__":
    unittest.main()
