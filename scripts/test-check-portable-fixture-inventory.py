"""Offline checks for fixture TOC evidence, with no archives or connections."""

from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

SCRIPT = Path(__file__).with_name("check-portable-fixture-inventory.py")
VALID = (
    ";     dbname: wf_source\n"
    "3500; 0 8200 TABLE DATA public wf_portable_source_marker wf_recovery_admin\n"
    "3501; 0 8201 TABLE DATA public alembic_version wf_recovery_admin\n"
    "3502; 0 8202 TABLE DATA public schedule_slots wf_recovery_admin\n"
    "3503; 0 8203 TABLE DATA public schedule_bookings wf_recovery_admin\n"
)


class PortableInventoryTest(unittest.TestCase):
    def run_check(self, contents):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "inventory"
            path.write_text(contents, encoding="utf-8")
            return subprocess.run(
                [sys.executable, str(SCRIPT), str(path)], capture_output=True,
                text=True, check=False, timeout=10,
            )

    def assert_refused(self, contents, reason):
        result = self.run_check(contents)
        self.assertEqual(result.returncode, 1)
        self.assertIn(reason, result.stderr)
        self.assertIn("Restore was not attempted", result.stderr)
        self.assertEqual(result.stdout, "")

    def test_passes_for_full_synthetic_inventory(self):
        result = self.run_check(VALID)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_missing_booking_data_even_when_booking_schema_is_present(self):
        self.assert_refused(
            VALID.replace("TABLE DATA public schedule_bookings", "TABLE public schedule_bookings"),
            "required synthetic source table",
        )

    def test_duplicate_source_metadata_cannot_satisfy_exact_inventory(self):
        for suffix in (";     dbname: wf_neighbor\n", ";     dbname: wf_source\n"):
            with self.subTest(suffix=suffix):
                self.assert_refused(VALID + suffix, "exactly one synthetic source database header")
        self.assert_refused(
            VALID + "3550; 0 8202 TABLE DATA public schedule_slots wf_recovery_admin\n",
            "required synthetic source table",
        )

    def test_neighbor_platform_and_acl_entries_remain_excluded(self):
        for entry in (
            "TABLE DATA public wf_portable_neighbor_marker",
            "TABLE DATA public platform_monthly_invoices",
            "DEFAULT ACL public DEFAULT PRIVILEGES FOR TABLES",
        ):
            with self.subTest(entry=entry):
                self.assert_refused(VALID + f"3600; 0 8209 {entry} wf_recovery_admin\n", "excluded")


if __name__ == "__main__":
    unittest.main()
