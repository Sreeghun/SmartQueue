#!/usr/bin/env python3
"""Check a redacted staging media record offline; never verify staging."""

import argparse
import json
import re
import sys
from pathlib import Path

CHECKS = ("intake-processing", "private-review", "publication", "withdrawal-cache", "retention-cleanup")
FLAGS = {
    "intake-processing": ("isolated_scanner", "both_clean_scans", "outage_left_private", "retry_rescanned"),
    "private-review": ("sanitized_preview_only", "unauthenticated_and_neighbor_denied", "approval_left_private"),
    "publication": ("approved_role", "reviewed_derivative_only", "source_stayed_private",
                    "audit_matches", "neighbor_unchanged"),
    "withdrawal-cache": ("visible_before_withdrawal", "origin_listing_and_url_hidden",
                         "cache_listing_and_url_hidden"),
    "retention-cleanup": ("unpublish_did_not_delete", "retention_point_honored",
                          "neighbor_unchanged", "audit_retained"),
}
WITHDRAWAL_TIMINGS = (
    "origin_listing_hidden_ms", "origin_url_hidden_ms",
    "cache_listing_hidden_ms", "cache_url_hidden_ms",
)
SHA = re.compile(r"[0-9a-f]{40}")
REFERENCE = re.compile(r"EVID-[A-Z0-9]{8,24}")


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Repeated JSON field.")
        result[key] = value
    return result


def inspect(record, revision):
    if (not SHA.fullmatch(revision) or not isinstance(record, dict)
            or set(record) != {"schema", "revision", "scope", "observations"}
            or record["schema"] != "staging-media-v1" or record["revision"] != revision
            or record["scope"] != "isolated-staging-synthetic"
            or not isinstance(record["observations"], list)):
        raise ValueError("Expected exact revision and isolated-staging synthetic scope.")
    results = dict.fromkeys(CHECKS, "pending")
    for observation in record["observations"]:
        if not isinstance(observation, dict) or set(observation) != {"check", "outcome", "evidence_ref", "details"}:
            raise ValueError("Invalid observation fields.")
        check, outcome, reference, details = (observation[key] for key in ("check", "outcome", "evidence_ref", "details"))
        if (not isinstance(check, str) or check not in results or results[check] != "pending"
                or outcome not in ("pass", "fail", "blocked")
                or not isinstance(reference, str) or not REFERENCE.fullmatch(reference)
                or not isinstance(details, dict)):
            raise ValueError("Invalid or repeated observation.")
        required = set(FLAGS[check])
        measurements = ()
        if check == "withdrawal-cache":
            measurements = tuple((field, "accepted_limit_ms") for field in WITHDRAWAL_TIMINGS)
        if check == "intake-processing":
            measurements = (("definitions_age_seconds", "accepted_age_seconds"),)
        required.update(key for pair in measurements for key in pair)
        if outcome == "pass":
            if set(details) != required or any(details[field] is not True for field in FLAGS[check]):
                raise ValueError("Pass is missing required observed outcomes.")
            for observed, limit in measurements:
                actual, approved = details[observed], details[limit]
                if (type(actual) is not int or type(approved) is not int
                        or not 0 <= actual <= approved or approved <= 0):
                    raise ValueError("Recorded measurement did not meet its accepted limit.")
        elif details:
            raise ValueError("Fail and blocked notes belong in the separate approved evidence.")
        results[check] = f"recorded-{outcome}"
    return {"revision": revision, "staging_independently_verified": False,
            "recorded_coverage_complete": all(status == "recorded-pass" for status in results.values()),
            "checks": results}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("record", type=Path)
    parser.add_argument("--revision", required=True)
    args = parser.parse_args()
    try:
        if not args.record.is_file():
            raise ValueError("Evidence must be a local regular file.")
        with args.record.open("rb") as contents:
            raw = contents.read(32769)
        if len(raw) > 32768:
            raise ValueError("Staging record exceeds 32 KiB.")
        result = inspect(json.loads(raw, object_pairs_hook=unique_object), args.revision)
    except (OSError, ValueError):
        print("Invalid staging media record; check scope, outcome and measurement fields.", file=sys.stderr)
        return 2
    print(json.dumps(result, indent=2))
    return 0 if result["recorded_coverage_complete"] else 1


if __name__ == "__main__":
    sys.exit(main())
