"""Synthetic timing and provenance fixtures only; no backup or database."""

import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

SCRIPT = Path(__file__).with_name("check-managed-recovery-record.py")
REVISION = "a" * 40
TIMES = {"recovered_through_ms": 1000, "archive_available_ms": 1600,
         "incident_started_ms": 2000, "service_verified_ms": 2300}
FACTS = dict.fromkeys(("encrypted_off_host", "separate_restore_target", "origin_retired",
                       "restored_application_verified", "neighbor_remained_available",
                       "least_privilege_verified", "retention_and_deletion_verified"), True)


COMPONENTS = {
    k: {"mode": v, "evidence_ref": "EVID-EXAMPLE01"}
    for k, v in {"database": "native_archive", "media": "verified_absent",
                 "routing": "scoped_metadata", "credentials": "reissued"}.items()
}


class RecoveryRecordTest(unittest.TestCase):
    def check(self, *, strict=False, **overrides):
        with TemporaryDirectory() as directory:
            record = Path(directory) / "fixture.json"
            record.write_text(json.dumps({"schema": "managed-recovery-v1", "revision": REVISION,
                                          "scope": "isolated-staging-synthetic",
                                          "policy_ref": "EVID-POLICY01", "replay_ref": "EVID-REPLAY01",
                                          "export_sha256": "b" * 64, "replay_sha256": "b" * 64,
                                          "times": TIMES, "limits": {"rpo_ms": 1000, "rto_ms": 300},
                                          "observations": FACTS} | overrides))
            arguments = [sys.executable, str(SCRIPT), str(record), "--revision", REVISION]
            if strict:
                arguments.append("--require-component-scope")
            return subprocess.run(arguments, capture_output=True, check=False, text=True, timeout=10)

    def test_rpo_uses_watermark_not_archive_time_and_rto_includes_app_verification(self):
        result = self.check()
        self.assertEqual(result.returncode, 0, result.stderr)
        report = json.loads(result.stdout)
        self.assertFalse(report["staging_independently_verified"])
        self.assertFalse(report["components_documented"])
        self.assertEqual(report["recorded_objectives"], {
            "rpo": {"ms": 1000, "limit_ms": 1000, "met": True},
            "rto": {"ms": 300, "limit_ms": 300, "met": True},
        })
        delayed = self.check(times=dict(TIMES, service_verified_ms=2301), limits={"rpo_ms": 999, "rto_ms": 300})
        self.assertEqual(delayed.returncode, 1)
        self.assertEqual(json.loads(delayed.stdout)["unmet"], ["rpo_missed", "rto_missed"])

    def test_digest_or_application_mismatch_withholds_objectives(self):
        for overrides in ({"replay_sha256": "c" * 64},
                          {"observations": dict(FACTS, restored_application_verified=False)}):
            result = self.check(**overrides)
            self.assertEqual(result.returncode, 1)
            self.assertIsNone(json.loads(result.stdout)["recorded_objectives"])

    def test_missing_retention_or_neighbor_blocks_requirements_even_when_objectives_met(self):
        result = self.check(observations=dict(FACTS, retention_and_deletion_verified=False,
                                              neighbor_remained_available=False))
        self.assertEqual(result.returncode, 1)
        report = json.loads(result.stdout)
        self.assertFalse(report["recorded_requirements_met"])
        self.assertTrue(report["recorded_objectives"]["rto"]["met"])
        self.assertCountEqual(report["unmet"], ["retention_and_deletion_verified", "neighbor_remained_available"])

    def test_strict_receipt_does_not_count_legacy_timing_only_evidence(self):
        result = self.check(strict=True)
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertEqual(json.loads(result.stdout)["unmet"], ["component_scope_missing"])

    def test_strict_receipt_accepts_media_archive_or_verified_absence(self):
        for mode in ("verified_absent", "object_archive"):
            with self.subTest(mode=mode):
                result = self.check(strict=True, components=COMPONENTS | {
                    "media": COMPONENTS["media"] | {"mode": mode},
                })
                self.assertEqual(result.returncode, 0, result.stderr)
                report = json.loads(result.stdout)
                self.assertTrue(report["components_documented"])
                self.assertFalse(report["staging_independently_verified"])

    def test_invalid_scope_and_unredacted_references_never_count(self):
        for invalid in (
            {k: v for k, v in COMPONENTS.items() if k != "credentials"},
            COMPONENTS | {"media": COMPONENTS["media"] | {"mode": "none"}},
            COMPONENTS | {"credentials": COMPONENTS["credentials"] | {"evidence_ref": "secret://test"}},
        ):
            with self.subTest(invalid=invalid):
                result = self.check(strict=True, components=invalid)
                self.assertEqual(result.returncode, 2)
                self.assertEqual(result.stdout, "")

    def test_refuses_late_archive_and_wrong_scope(self):
        for overrides in ({"times": dict(TIMES, archive_available_ms=2001)},
                          {"scope": "local-only"}, {"revision": "c" * 40}):
            result = self.check(**overrides)
            self.assertEqual(result.returncode, 2)
            self.assertEqual(result.stdout, "")


if __name__ == "__main__":
    unittest.main()
