#!/usr/bin/env python3
"""Summarize manually recorded Phase 1 observations; never certify a release."""
import argparse
import json
import os
import re
import stat
import sys
from pathlib import Path

NATIVE = ("booking", "foreground-privacy", "notification-delivery")
PHYSICAL = (
    "reception-qr-check-in",
    "reception-qr-start-serving",
    "kiosk-status-qr",
    "waiting-room-narrow-layout",
)
EXPECTED = {
    **{f"{platform}:{case}": frozenset({f"{platform}-installed-build"})
       for platform in ("android", "ios") for case in NATIVE},
    **{case: frozenset({"android-physical-browser", "ios-physical-browser"})
       for case in PHYSICAL},
}
FALLBACK = {"expo-go", "expo-export", "emulator", "desktop-browser"}
OUTCOMES = {"pass", "fail", "skipped"}
SHA = re.compile(r"[0-9a-f]{40}")
ARTIFACT = re.compile(r"[0-9a-f]{64}")


def unique_object(pairs):
    obj = {}
    for key, value in pairs:
        if key in obj:
            raise ValueError("Duplicate JSON field")
        obj[key] = value
    return obj


QR_PASS_DETAILS = {
    "reception-qr-check-in": {
        "camera_used": True, "before_action": "confirmed", "after_action": "checked-in",
    },
    "reception-qr-start-serving": {
        "camera_used": True, "before_action": "confirmed", "after_action": "serving",
    },
    "kiosk-status-qr": {
        "camera_used": True, "signed_out": True, "initial_status": "waiting",
        "after_cancellation": "cancelled", "details_cleared_after_lane_close": True,
    },
}


def matching_qr_details(value, expected):
    # Exact booleans matter: JSON number 1 is not an observation of true.
    return (isinstance(value, dict) and value.keys() == expected.keys()
            and all(type(value[key]) is type(fact) and value[key] == fact
                    for key, fact in expected.items()))


def summarize(payload, revision, *, require_qr_details=False):
    if not SHA.fullmatch(revision):
        raise ValueError("Expected a full lowercase source commit SHA")
    if (not isinstance(payload, dict)
            or set(payload) != {"version", "revision", "observations"}
            or type(payload["version"]) is not int or payload["version"] != 1
            or payload["revision"] != revision
            or not isinstance(payload["observations"], list)):
        raise ValueError("Invalid evidence schema or mismatched source commit SHA")
    result = {case: "pending" for case in EXPECTED}
    seen = set()
    native_builds = {}
    candidates = {}
    for row in payload["observations"]:
        if not isinstance(row, dict):
            raise ValueError("Observation must be an object")
        case, mode, outcome = (row.get(field) for field in ("case", "mode", "outcome"))
        if (not all(isinstance(value, str) for value in (case, mode, outcome))
                or case not in EXPECTED or outcome not in OUTCOMES
                or mode not in (EXPECTED[case] | FALLBACK)):
            raise ValueError("Unrecognized or mismatched case, mode, or outcome")
        installed = mode.endswith("-installed-build")
        required = {"case", "mode", "outcome"}
        optional = set()
        if installed:
            if outcome == "skipped":
                optional.add("artifact_sha256")
            else:
                required.add("artifact_sha256")
        qr_expected = QR_PASS_DETAILS.get(case) if mode in EXPECTED[case] and outcome == "pass" else None
        if qr_expected is not None:
            optional.add("qr_details")
            if require_qr_details:
                required.add("qr_details")
            if "qr_details" in row and not matching_qr_details(row["qr_details"], qr_expected):
                raise ValueError("Physical QR pass details do not match the required observed transition")
        if require_qr_details and qr_expected is not None and "qr_details" not in row:
            raise ValueError("Strict QR receipt is missing physical pass details")
        if not required <= row.keys() <= required | optional:
            raise ValueError("Invalid observation fields")
        if "artifact_sha256" in row:
            digest = row["artifact_sha256"]
            if not isinstance(digest, str) or not ARTIFACT.fullmatch(digest):
                raise ValueError("Installed build requires its artifact SHA-256")
            if native_builds.setdefault(mode, digest) != digest:
                raise ValueError("Cannot combine observations from different installed builds")
        if (case, mode) in seen or (mode not in FALLBACK and case in candidates):
            raise ValueError("Duplicate observation; use a single current device result per case")
        seen.add((case, mode))
        if mode not in FALLBACK:
            candidates[case] = mode
            result[case] = {"pass": "recorded-pass", "fail": "recorded-fail",
                            "skipped": "skipped"}[outcome]
        elif case not in candidates:
            if outcome != "skipped":
                result[case] = "fallback-only"
            elif result[case] == "pending":
                result[case] = "fallback-skipped"
    if len(native_builds) == 2 and len(set(native_builds.values())) == 1:
        raise ValueError("Android and iOS must identify different installed artifacts")
    def scope(cases):
        passed = sum(result[case] == "recorded-pass" for case in cases)
        return {"required": len(cases), "recorded_passes": passed, "complete": passed == len(cases)}

    surfaces = {
        "android_installed": scope(tuple(f"android:{case}" for case in NATIVE)),
        "ios_installed": scope(tuple(f"ios:{case}" for case in NATIVE)),
        "physical_browser": scope(PHYSICAL),
    }
    # Overall browser coverage allows either platform for each case. Retain
    # per-mode passes so a mixed receipt cannot imply a complete browser run
    # on either OS, and so skipped or fallback rows cannot count here.
    browser_passes = {
        mode: [case for case in PHYSICAL
               if candidates.get(case) == mode and result[case] == "recorded-pass"]
        for mode in ("android-physical-browser", "ios-physical-browser")
    }
    return {
        "revision": revision,
        "basis": "manual-observations-not-independent-verification",
        "qr_pass_details_required": require_qr_details,
        "physical_coverage_complete": all(surface["complete"] for surface in surfaces.values()),
        "coverage_by_surface": surfaces,
        "recorded_browser_passes_by_mode": browser_passes,
        "cases": result,
    }


def read_evidence(path):
    # The size bound is useful only for files, not a pipe awaiting a writer.
    if not path.is_file():
        raise ValueError("Evidence must be a regular file")
    flags = os.O_RDONLY | getattr(os, "O_NONBLOCK", 0) | getattr(os, "O_BINARY", 0)
    with os.fdopen(os.open(path, flags), "rb") as evidence:
        if not stat.S_ISREG(os.fstat(evidence.fileno()).st_mode):
            raise ValueError("Evidence must be a regular file")
        return evidence.read(65537)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("evidence", type=Path)
    parser.add_argument("--revision", required=True, help="Full candidate Git commit SHA")
    parser.add_argument("--require-qr-details", action="store_true",
                        help="Require explicit camera and expected state observations for physical QR passes")
    args = parser.parse_args()
    try:
        raw = read_evidence(args.evidence)
        if len(raw) > 65536:
            raise ValueError("Evidence exceeds 64 KiB")
        summary = summarize(json.loads(raw, object_pairs_hook=unique_object), args.revision,
                            require_qr_details=args.require_qr_details)
    except (OSError, ValueError) as error:
        print("Invalid physical acceptance evidence:", error, file=sys.stderr)
        return 2
    print(json.dumps(summary, indent=2))
    return 0 if summary["physical_coverage_complete"] else 1


if __name__ == "__main__":
    sys.exit(main())
