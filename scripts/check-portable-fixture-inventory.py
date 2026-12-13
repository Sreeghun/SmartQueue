#!/usr/bin/env python3
"""Check pg_restore --list output for the disposable portable recovery fixture only."""

import argparse
from collections import Counter
from pathlib import Path
import re
import sys

REQUIRED_DATA = {"wf_portable_source_marker", "alembic_version", "schedule_slots", "schedule_bookings"}
EXCLUDED = re.compile(r"wf_portable_(?:neighbor|platform)_marker|platform_monthly_invoices|\s(?:DEFAULT )?ACL\s")


def verify_inventory(lines):
    database_headers = []
    public_data = Counter()
    for line in lines:
        db = re.fullmatch(r";\s+dbname:\s*(\S+)\s*", line)
        if db:
            database_headers.append(db[1])
        if line.startswith(";"):
            continue
        if EXCLUDED.search(line):
            return "An excluded neighbor, platform or ACL entry is present."
        data = re.match(r"^\d+;\s+\d+\s+\d+\s+TABLE DATA public (\S+)\s", line)
        if data:
            public_data[data[1]] += 1
    if database_headers != ["wf_source"]:
        return "Expected exactly one synthetic source database header."
    if any(public_data[name] != 1 for name in REQUIRED_DATA):
        return "Expected exactly one data entry per required synthetic source table."
    return None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("inventory", type=Path)
    args = parser.parse_args()
    try:
        with args.inventory.open(encoding="utf-8") as lines:
            problem = verify_inventory(lines)
    except (OSError, UnicodeError):
        problem = "Unable to read synthetic archive inventory."
    if problem:
        print(f"{problem} Restore was not attempted.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
