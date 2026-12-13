"""Exercise only generated handoff records; no media or staging connection."""

import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

SCRIPT = Path(__file__).with_name("check-media-staging-record.py")
REVISION = "a" * 40
WITHDRAWAL = {"visible_before_withdrawal": True, "origin_listing_and_url_hidden": True,
              "cache_listing_and_url_hidden": True, "origin_listing_hidden_ms": 29,
              "origin_url_hidden_ms": 32, "cache_listing_hidden_ms": 43,
              "cache_url_hidden_ms": 50, "accepted_limit_ms": 50}
PUBLICATION = dict.fromkeys(("approved_role", "reviewed_derivative_only",
                             "source_stayed_private", "audit_matches", "neighbor_unchanged"), True)
INTAKE = {"isolated_scanner": True, "both_clean_scans": True, "outage_left_private": True,
          "retry_rescanned": True, "definitions_age_seconds": 12, "accepted_age_seconds": 60}


def row(check, details, outcome="pass"):
    return {"check": check, "details": details, "outcome": outcome, "evidence_ref": "EVID-FIXTURE1"}


class MediaRecordTest(unittest.TestCase):
    def check(self, rows, **overrides):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "record.json"
            path.write_text(json.dumps({"schema": "staging-media-v1", "revision": REVISION,
                                        "scope": "isolated-staging-synthetic",
                                        "observations": rows} | overrides))
            return subprocess.run([sys.executable, str(SCRIPT), str(path), "--revision", REVISION],
                                  capture_output=True, check=False, text=True, timeout=5)

    def test_complete_redacted_record_is_never_independent_verification(self):
        result = self.check([
            row("intake-processing", INTAKE),
            row("private-review", dict.fromkeys(
                ("sanitized_preview_only", "unauthenticated_and_neighbor_denied", "approval_left_private"), True)),
            row("publication", PUBLICATION),
            row("withdrawal-cache", WITHDRAWAL),
            row("retention-cleanup", dict.fromkeys(
                ("unpublish_did_not_delete", "retention_point_honored", "neighbor_unchanged", "audit_retained"), True)),
        ])
        self.assertEqual(result.returncode, 0, result.stderr)
        report = json.loads(result.stdout)
        self.assertTrue(report["recorded_coverage_complete"])
        self.assertFalse(report["staging_independently_verified"])

    def test_origin_only_or_late_edge_removal_cannot_be_marked_passed(self):
        for details in (dict(WITHDRAWAL, cache_listing_and_url_hidden=False),
                        dict(WITHDRAWAL, cache_url_hidden_ms=51),
                        dict(WITHDRAWAL, origin_url_hidden_ms=51),
                        dict(WITHDRAWAL, origin_listing_and_url_hidden=1)):
            with self.subTest(details=details):
                result = self.check([row("withdrawal-cache", details)])
                self.assertEqual(result.returncode, 2)
                self.assertEqual(result.stdout, "")

    def test_withdrawal_requires_each_listing_and_old_url_measurement(self):
        fields = ("origin_listing_hidden_ms", "origin_url_hidden_ms",
                  "cache_listing_hidden_ms", "cache_url_hidden_ms")
        for field in fields:
            with self.subTest(field=field):
                details = {key: value for key, value in WITHDRAWAL.items() if key != field}
                # One general elapsed time cannot fill in a missing surface.
                result = self.check([row("withdrawal-cache", dict(details, observed_ms=30))])
                self.assertEqual(result.returncode, 2)
                self.assertEqual(result.stdout, "")

    def test_reviewed_derivative_does_not_prove_original_stayed_private(self):
        missing = {key: flag for key, flag in PUBLICATION.items() if key != "source_stayed_private"}
        for details in (missing, dict(PUBLICATION, source_stayed_private=False),
                        dict(PUBLICATION, source_stayed_private=1)):
            with self.subTest(details=details):
                result = self.check([row("publication", details)])
                self.assertEqual(result.returncode, 2)
                self.assertEqual(result.stdout, "")

        result = self.check([row("publication", PUBLICATION)])
        self.assertEqual(result.returncode, 1)
        report = json.loads(result.stdout)
        self.assertEqual(report["checks"]["publication"], "recorded-pass")
        self.assertEqual(report["checks"]["withdrawal-cache"], "pending")
        self.assertFalse(report["recorded_coverage_complete"])

    def test_stale_definitions_block_pass_and_absent_cleanup_stays_pending(self):
        result = self.check([row("intake-processing", dict(INTAKE, definitions_age_seconds=61))])
        self.assertEqual(result.returncode, 2)
        result = self.check([row("intake-processing", {}, outcome="blocked")])
        self.assertEqual(result.returncode, 1)
        report = json.loads(result.stdout)
        self.assertEqual(report["checks"]["intake-processing"], "recorded-blocked")
        self.assertEqual(report["checks"]["retention-cleanup"], "pending")
        self.assertFalse(report["recorded_coverage_complete"])

    def test_local_scope_and_repeat_are_refused_without_echo_of_free_text(self):
        self.assertEqual(self.check([], scope="local-synthetic").returncode, 2)
        check = row("withdrawal-cache", WITHDRAWAL)
        self.assertEqual(self.check([check, check]).returncode, 2)
        result = self.check([dict(check, evidence_ref="synthetic private detail")])
        self.assertEqual(result.returncode, 2)
        self.assertNotIn("synthetic private detail", result.stderr)


if __name__ == "__main__":
    unittest.main()
