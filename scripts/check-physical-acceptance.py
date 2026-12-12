#!/usr/bin/env python3
"""Summarize manually recorded Phase 1 observations; never certify a release."""
import argparse
import json
import re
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


def summarize(payload, revision):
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
    candidates = set()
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
            candidates.add(case)
            result[case] = {"pass": "recorded-pass", "fail": "recorded-fail",
                            "skipped": "skipped"}[outcome]
        elif case not in candidates:
            if outcome != "skipped":
                result[case] = "fallback-only"
            elif result[case] == "pending":
                result[case] = "fallback-skipped"
    if len(native_builds) == 2 and len(set(native_builds.values())) == 1:
        raise ValueError("Android and iOS must identify different installed artifacts")
    return {
        "revision": revision,
        "basis": "manual-observations-not-independent-verification",
        "physical_coverage_complete": all(status == "recorded-pass" for status in result.values()),
        "cases": result,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("evidence", type=Path)
    parser.add_argument("--revision", required=True, help="Full candidate Git commit SHA")
    args = parser.parse_args()
    try:
        with args.evidence.open("rb") as evidence:
            raw = evidence.read(65537)
        if len(raw) > 65536:
            raise ValueError("Evidence exceeds 64 KiB")
        summary = summarize(json.loads(raw, object_pairs_hook=unique_object), args.revision)
    except (OSError, ValueError) as error:
        print("Invalid physical acceptance evidence:", error, file=sys.stderr)
        return 2
    print(json.dumps(summary, indent=2))
    return 0 if summary["physical_coverage_complete"] else 1


if __name__ == "__main__":
    sys.exit(main())
