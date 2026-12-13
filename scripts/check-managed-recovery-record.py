#!/usr/bin/env python3
"""Check a redacted staging recovery receipt; never attest an off-host restore."""

import argparse
import json
import re
import sys
from pathlib import Path

TIMES = ("recovered_through_ms", "archive_available_ms", "incident_started_ms", "service_verified_ms")
OBSERVATIONS = ("encrypted_off_host", "separate_restore_target", "origin_retired",
                "restored_application_verified", "neighbor_remained_available",
                "least_privilege_verified", "retention_and_deletion_verified")
SHA = re.compile(r"[0-9a-f]{40}")
DIGEST = re.compile(r"[0-9a-f]{64}")
REFERENCE = re.compile(r"EVID-[A-Z0-9]{8,24}")
FIELDS = {"schema", "revision", "scope", "policy_ref", "replay_ref", "export_sha256",
          "replay_sha256", "times", "limits", "observations"}


def unique_object(pairs):
    result = {}
    for field, value in pairs:
        if field in result:
            raise ValueError("Repeated field.")
        result[field] = value
    return result


def component_scope_matches(components):
    modes = {"database": {"native_archive"}, "media": {"object_archive", "verified_absent"},
             "routing": {"scoped_metadata"}, "credentials": {"reissued"}}
    if not isinstance(components, dict) or set(components) != set(modes):
        raise ValueError("Expected all four recovery components.")
    for name, item in components.items():
        if (not isinstance(item, dict) or set(item) != {"mode", "evidence_ref"}
                or not isinstance(item["mode"], str) or item["mode"] not in modes[name]
                or not isinstance(item["evidence_ref"], str)
                or not REFERENCE.fullmatch(item["evidence_ref"])):
            raise ValueError("Invalid recovery component evidence.")
    return True


def inspect(record, revision, *, require_component_scope=False):
    if (not SHA.fullmatch(revision) or not isinstance(record, dict)
            or set(record) not in (FIELDS, FIELDS | {"components"})
            or record["schema"] != "managed-recovery-v1" or record["revision"] != revision
            or record["scope"] != "isolated-staging-synthetic"):
        raise ValueError("Expected the isolated staging receipt for the exact revision.")
    for key, pattern in (("policy_ref", REFERENCE), ("replay_ref", REFERENCE),
                         ("export_sha256", DIGEST), ("replay_sha256", DIGEST)):
        if not isinstance(record[key], str) or not pattern.fullmatch(record[key]):
            raise ValueError("Incomplete redacted references or digest.")
    times, limits, facts = (record[key] for key in ("times", "limits", "observations"))
    if (not isinstance(times, dict) or set(times) != set(TIMES)
            or not isinstance(limits, dict) or set(limits) != {"rpo_ms", "rto_ms"}
            or not isinstance(facts, dict) or set(facts) != set(OBSERVATIONS)
            or any(type(value) is not int or value <= 0 for value in (*times.values(), *limits.values()))
            or any(type(value) is not bool for value in facts.values())):
        raise ValueError("Invalid timing or observation fields.")
    recovered, archived, incident, verified = (times[key] for key in TIMES)
    if not recovered <= archived <= incident < verified:
        raise ValueError("The recovered watermark, archive, incident and verification are out of order.")
    match = record["export_sha256"] == record["replay_sha256"]
    failures = ([] if match else ["archive_digest_mismatch"]) + [key for key in OBSERVATIONS if not facts[key]]
    components_documented = "components" in record and component_scope_matches(record["components"])
    if require_component_scope and not components_documented:
        failures.append("component_scope_missing")
    objectives = None
    if match and facts["restored_application_verified"] and facts["separate_restore_target"]:
        objectives = {
            "rpo": {"ms": incident - recovered, "limit_ms": limits["rpo_ms"]},
            "rto": {"ms": verified - incident, "limit_ms": limits["rto_ms"]},
        }
        for name, goal in objectives.items():
            goal["met"] = goal["ms"] <= goal["limit_ms"]
            if not goal["met"]:
                failures.append(f"{name}_missed")
    return {"revision": revision, "staging_independently_verified": False,
            "recorded_requirements_met": not failures, "replayed_digest_matches": match,
            "components_documented": components_documented,
            "recorded_objectives": objectives, "unmet": failures}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("record", type=Path)
    parser.add_argument("--revision", required=True)
    parser.add_argument("--require-component-scope", action="store_true",
                        help="Require redacted references for all recovery components without verifying their contents.")
    args = parser.parse_args()
    try:
        if not args.record.is_file():
            raise ValueError("Expected a local regular file.")
        with args.record.open("rb") as handle:
            raw = handle.read(32769)
        if len(raw) > 32768:
            raise ValueError("Receipt exceeds 32 KiB.")
        report = inspect(json.loads(raw, object_pairs_hook=unique_object), args.revision,
                         require_component_scope=args.require_component_scope)
    except (OSError, ValueError):
        print("Invalid staging recovery receipt; check revision, references, and ordered timing fields.", file=sys.stderr)
        return 2
    print(json.dumps(report, indent=2))
    return 0 if report["recorded_requirements_met"] else 1


if __name__ == "__main__":
    sys.exit(main())
