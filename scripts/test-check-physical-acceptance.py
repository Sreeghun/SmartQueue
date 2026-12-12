import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("check-physical-acceptance.py")
REVISION = "a" * 40


def native(case, platform, result="pass", artifact=None):
    return {"case": f"{platform}:{case}", "mode": f"{platform}-installed-build",
            "outcome": result, "artifact_sha256": artifact or {"android": "a", "ios": "b"}[platform] * 64}


class AcceptanceEvidenceTests(unittest.TestCase):
    def check(self, rows=(), *, revision=REVISION, raw=None):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "record.json"
            path.write_text(raw or json.dumps({"version": 1, "revision": revision,
                                               "observations": list(rows)}), encoding="utf-8")
            proc = subprocess.run([sys.executable, SCRIPT, path, "--revision", REVISION],
                                  capture_output=True, text=True, check=False)
        return proc.returncode, json.loads(proc.stdout) if proc.stdout else proc.stderr

    def test_absent_rows_and_fallback_cannot_fill_native_or_camera_evidence(self):
        modes = ("expo-go", "desktop-browser", "emulator", "expo-export")
        code, report = self.check(
            {"case": "android:booking", "mode": mode, "outcome": "pass"} for mode in modes
        )
        self.assertEqual(code, 1)
        self.assertEqual(report["cases"]["android:booking"], "fallback-only")
        self.assertEqual(report["cases"]["ios:booking"], "pending")
        self.assertEqual(report["cases"]["reception-qr-start-serving"], "pending")

    def test_skipped_fallback_is_distinct_and_never_replaces_a_run(self):
        case = "android:booking"
        skipped = {"case": case, "mode": "expo-go", "outcome": "skipped"}
        ran = {"case": case, "mode": "emulator", "outcome": "pass"}
        code, report = self.check([skipped])
        self.assertEqual(code, 1)
        self.assertEqual(report["cases"][case], "fallback-skipped")
        for rows in ([skipped, ran], [ran, skipped]):
            with self.subTest(rows=rows):
                code, report = self.check(rows)
                self.assertEqual(code, 1)
                self.assertEqual(report["cases"][case], "fallback-only")
        for rows in ([skipped, native("booking", "android")],
                     [native("booking", "android"), skipped]):
            with self.subTest(rows=rows):
                code, report = self.check(rows)
                self.assertEqual(code, 1)
                self.assertEqual(report["cases"][case], "recorded-pass")

    def test_checkin_does_not_cover_start_and_serving(self):
        code, report = self.check([{"case": "reception-qr-check-in",
                                    "mode": "android-physical-browser", "outcome": "pass"}])
        self.assertEqual(code, 1)
        self.assertEqual(report["cases"]["reception-qr-check-in"], "recorded-pass")
        self.assertEqual(report["cases"]["reception-qr-start-serving"], "pending")

    def test_native_fail_is_not_replaced_by_fallback_pass_and_skip_is_visible(self):
        code, report = self.check([
            native("foreground-privacy", "android", "fail"),
            {"case": "android:foreground-privacy", "mode": "expo-go", "outcome": "pass"},
            native("notification-delivery", "android", "skipped"),
        ])
        self.assertEqual(code, 1)
        self.assertEqual(report["cases"]["android:foreground-privacy"], "recorded-fail")
        self.assertEqual(report["cases"]["android:notification-delivery"], "skipped")

    def test_skipped_native_case_can_be_recorded_without_an_installed_artifact(self):
        skipped = {"case": "ios:notification-delivery", "mode": "ios-installed-build", "outcome": "skipped"}
        code, report = self.check([skipped, native("booking", "ios")])
        self.assertEqual(code, 1)
        self.assertEqual(report["cases"]["ios:notification-delivery"], "skipped")
        self.assertEqual(report["cases"]["ios:booking"], "recorded-pass")
        self.assertFalse(report["physical_coverage_complete"])
        for outcome in ("pass", "fail"):
            with self.subTest(outcome=outcome):
                self.assertEqual(self.check([dict(skipped, outcome=outcome)])[0], 2)
        self.assertEqual(self.check([dict(skipped, artifact_sha256="invalid")])[0], 2)
        self.assertEqual(self.check([dict(skipped, artifact_sha256="f" * 64),
                                    native("booking", "ios")])[0], 2)

    def test_all_exact_observations_complete_coverage_only(self):
        code, report = self.check([
            *(native(case, platform) for platform in ("android", "ios")
              for case in ("booking", "foreground-privacy", "notification-delivery")),
            *({"case": case, "mode": "ios-physical-browser", "outcome": "pass"}
              for case in ("reception-qr-check-in", "reception-qr-start-serving",
                           "kiosk-status-qr", "waiting-room-narrow-layout")),
        ])
        self.assertEqual(code, 0)
        self.assertTrue(report["physical_coverage_complete"])
        self.assertEqual(report["basis"], "manual-observations-not-independent-verification")

    def test_rejects_stale_mixed_and_duplicate_evidence(self):
        self.assertEqual(self.check(revision="b" * 40)[0], 2)
        self.assertEqual(self.check([native("booking", "android")] * 2)[0], 2)
        self.assertEqual(self.check([native("booking", "android"),
                                    native("foreground-privacy", "android", artifact="f" * 64)])[0], 2)
        self.assertEqual(self.check([native("booking", "android"),
                                    native("booking", "ios", artifact="a" * 64)])[0], 2)
        wrong_platform = dict(native("booking", "android"), mode="ios-installed-build")
        self.assertEqual(self.check([wrong_platform])[0], 2)
        self.assertEqual(self.check(raw='{"version":1,"version":1}')[0], 2)

    def test_rejects_free_text_or_non_identifying_installed_build(self):
        invalid_row = dict(native("booking", "ios"), artifact_sha256="")
        self.assertEqual(self.check([invalid_row])[0], 2)
        self.assertEqual(self.check([dict(native("booking", "ios"), extra="unexpected")])[0], 2)


if __name__ == "__main__":
    unittest.main()
