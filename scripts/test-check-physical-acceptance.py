import json
import os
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
    def check(self, rows=(), *, revision=REVISION, raw=None, strict=False):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "record.json"
            path.write_text(raw or json.dumps({"version": 1, "revision": revision,
                                               "observations": list(rows)}), encoding="utf-8")
            proc = subprocess.run([sys.executable, SCRIPT, path, "--revision", REVISION,
                                   *(["--require-qr-details"] if strict else [])],
                                  capture_output=True, text=True, check=False)
        return proc.returncode, json.loads(proc.stdout) if proc.stdout else proc.stderr

    @unittest.skipUnless(hasattr(os, "mkfifo"), "named-pipe fixture requires POSIX")
    def test_named_pipe_is_rejected_without_waiting_for_a_writer(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "not-a-record"
            os.mkfifo(path)
            result = subprocess.run([sys.executable, SCRIPT, path, "--revision", REVISION],
                                    capture_output=True, text=True, check=False, timeout=2)
        self.assertEqual(result.returncode, 2)
        self.assertIn("Evidence must be a regular file", result.stderr)
        self.assertEqual(result.stdout, "")

    def test_regular_file_limit_includes_exact_boundary(self):
        payload = json.dumps({"version": 1, "revision": REVISION, "observations": []})
        exact = payload.ljust(65536)
        self.assertEqual(self.check(raw=exact)[0], 1)
        code, error = self.check(raw=exact + " ")
        self.assertEqual(code, 2)
        self.assertIn("Evidence exceeds 64 KiB", error)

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
        self.assertTrue(all(scope["complete"] for scope in report["coverage_by_surface"].values()))

    def test_new_release_receipt_requires_qr_details_even_when_every_case_is_marked_pass(self):
        rows = [
            *(native(case, platform) for platform in ("android", "ios")
              for case in ("booking", "foreground-privacy", "notification-delivery")),
            *({"case": case, "mode": "ios-physical-browser", "outcome": "pass"}
              for case in ("reception-qr-check-in", "reception-qr-start-serving",
                           "kiosk-status-qr", "waiting-room-narrow-layout")),
        ]
        self.assertEqual(self.check(rows)[0], 0)  # Historical compatibility only.
        code, error = self.check(rows, strict=True)
        self.assertEqual(code, 2)
        self.assertIn("missing physical pass details", error)
        rows[6]["qr_details"] = {"camera_used": True, "before_action": "confirmed",
                                 "after_action": "checked-in"}
        rows[7]["qr_details"] = {"camera_used": True, "before_action": "confirmed",
                                 "after_action": "serving"}
        rows[8]["qr_details"] = {"camera_used": True, "signed_out": True,
                                 "initial_status": "waiting", "after_cancellation": "cancelled",
                                 "details_cleared_after_lane_close": True}
        code, report = self.check(rows, strict=True)
        self.assertEqual(code, 0)
        self.assertTrue(report["physical_coverage_complete"])
        self.assertEqual(report["basis"], "manual-observations-not-independent-verification")

    def test_complete_physical_browser_coverage_never_counts_as_an_installed_platform(self):
        browser = [
            {"case": case, "mode": "android-physical-browser", "outcome": "pass"}
            for case in ("reception-qr-check-in", "reception-qr-start-serving",
                         "kiosk-status-qr", "waiting-room-narrow-layout")
        ]
        code, report = self.check([
            *browser,
            *(native(case, "android") for case in ("booking", "foreground-privacy", "notification-delivery")),
            {"case": "ios:booking", "mode": "desktop-browser", "outcome": "pass"},
            {"case": "ios:foreground-privacy", "mode": "ios-installed-build", "outcome": "skipped"},
        ])
        self.assertEqual(code, 1)
        self.assertFalse(report["physical_coverage_complete"])
        self.assertEqual(report["coverage_by_surface"], {
            "android_installed": {"required": 3, "recorded_passes": 3, "complete": True},
            "ios_installed": {"required": 3, "recorded_passes": 0, "complete": False},
            "physical_browser": {"required": 4, "recorded_passes": 4, "complete": True},
        })
        self.assertEqual(report["cases"]["ios:booking"], "fallback-only")
        self.assertEqual(report["cases"]["ios:foreground-privacy"], "skipped")
        self.assertEqual(report["cases"]["ios:notification-delivery"], "pending")
        for mode in ("ios-physical-browser", "android-physical-browser"):
            with self.subTest(mode=mode):
                wrong_surface = {"case": "ios:booking", "mode": mode, "outcome": "pass"}
                self.assertEqual(self.check([*browser, wrong_surface])[0], 2)

    def test_strict_qr_pass_requires_camera_and_exact_observed_state_transitions(self):
        start = {"case": "reception-qr-start-serving", "mode": "android-physical-browser", "outcome": "pass"}
        kiosk = {"case": "kiosk-status-qr", "mode": "android-physical-browser", "outcome": "pass"}
        checkin = dict(start, case="reception-qr-check-in")
        start_details = {"camera_used": True, "before_action": "confirmed", "after_action": "serving"}
        checkin_details = dict(start_details, after_action="checked-in")
        kiosk_details = {"camera_used": True, "signed_out": True, "initial_status": "waiting",
                         "after_cancellation": "cancelled", "details_cleared_after_lane_close": True}

        code, report = self.check([dict(start, qr_details=start_details),
                                   dict(kiosk, qr_details=kiosk_details),
                                   dict(checkin, qr_details=checkin_details)], strict=True)
        self.assertEqual(code, 1)  # Correct browser evidence still fills no native checks.
        self.assertTrue(report["qr_pass_details_required"])
        self.assertEqual(report["cases"]["ios:booking"], "pending")
        self.assertEqual(report["coverage_by_surface"]["physical_browser"]["recorded_passes"], 3)

        for row in (start, dict(start, qr_details=checkin_details),
                    dict(start, qr_details=dict(start_details, camera_used=1)),
                    dict(kiosk, qr_details=dict(kiosk_details, signed_out=False)),
                    dict(kiosk, qr_details=dict(kiosk_details, details_cleared_after_lane_close=False))):
            with self.subTest(row=row):
                code, message = self.check([row], strict=True)
                self.assertEqual(code, 2)
                self.assertIn("QR", message)
        code, report = self.check([dict(start, outcome="skipped"),
                                   dict(kiosk, outcome="fail")], strict=True)
        self.assertEqual(code, 1)
        self.assertEqual(report["cases"][start["case"]], "skipped")
        self.assertEqual(report["cases"][kiosk["case"]], "recorded-fail")

    def test_mixed_browser_receipt_preserves_per_mode_passes_without_overclaim(self):
        native_rows = [
            native(case, platform) for platform in ("android", "ios")
            for case in ("booking", "foreground-privacy", "notification-delivery")
        ]
        android_cases = ["reception-qr-check-in", "kiosk-status-qr"]
        ios_cases = ["reception-qr-start-serving", "waiting-room-narrow-layout"]
        browser_rows = [
            {"case": case, "mode": mode, "outcome": "pass"}
            for mode, cases in (("android-physical-browser", android_cases),
                                ("ios-physical-browser", ios_cases))
            for case in cases
        ]
        code, report = self.check([*native_rows, *browser_rows])
        self.assertEqual(code, 0)
        self.assertTrue(report["coverage_by_surface"]["physical_browser"]["complete"])
        self.assertEqual(report["recorded_browser_passes_by_mode"], {
            "android-physical-browser": android_cases,
            "ios-physical-browser": ios_cases,
        })

        case = browser_rows[0]["case"]
        browser_rows[0]["outcome"] = "skipped"
        code, report = self.check([*native_rows, *browser_rows, {
            "case": case, "mode": "desktop-browser", "outcome": "pass",
        }])
        self.assertEqual(code, 1)
        self.assertFalse(report["coverage_by_surface"]["physical_browser"]["complete"])
        self.assertEqual(report["recorded_browser_passes_by_mode"]["android-physical-browser"],
                         ["kiosk-status-qr"])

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
