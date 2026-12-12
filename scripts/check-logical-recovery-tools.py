#!/usr/bin/env python3
"""Check local PostgreSQL client versions without connecting to a database."""

from __future__ import annotations

import argparse
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

TOOLS = ("pg_dump", "pg_restore", "psql")


def check_tools(
    pg_bin: Path | None, major: int, expected_version: str | None = None
) -> tuple[dict[str, str], list[str]]:
    """Require all three genuine-looking version responses from the expected major."""
    versions: dict[str, str] = {}
    issues: list[str] = []
    # Don't forward ambient connection settings or credentials to client processes.
    env = {"LC_ALL": "C", "PATH": os.defpath}
    for name in TOOLS:
        # Resolve the name inside the supplied directory, never as a PATH list.
        found = shutil.which(name if pg_bin is None else str(pg_bin / name))
        if not found:
            issues.append(f"{name}: missing executable")
            continue
        try:
            result = subprocess.run(
                [str(Path(found).absolute()), "--version"],
                env=env,
                stdin=subprocess.DEVNULL,
                capture_output=True,
                text=True,
                encoding="ascii",
                errors="replace",
                timeout=5,
                check=True,
            )
        except subprocess.TimeoutExpired:
            issues.append(f"{name}: version check timed out")
            continue
        except (OSError, subprocess.SubprocessError):
            issues.append(f"{name}: version check failed")
            continue

        match = re.fullmatch(
            rf"{name} \(PostgreSQL\) ([1-9][0-9]*\.[0-9]+)(?: \([^\r\n]*\))?",
            result.stdout.rstrip("\r\n"),
        )
        if match is None or result.stderr:
            issues.append(f"{name}: unrecognized PostgreSQL version output")
            continue
        version = match[1]
        if version.split(".", 1)[0] != str(major):
            issues.append(f"{name}: expected major {major}, got {version}")
            continue
        if expected_version is not None and version != expected_version:
            issues.append(f"{name}: expected version {expected_version}, got {version}")
            continue
        versions[name] = version
    return versions, issues


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pg-bin", type=Path, help="Trusted client directory; defaults to PATH.")
    parser.add_argument("--expected-major", type=int, required=True, help="Planned same-major drill (10 or later).")
    parser.add_argument("--expected-version", help="Require an exact client version to repeat a recorded drill.")
    options = parser.parse_args()
    if options.expected_major < 10:
        parser.error("--expected-major must be 10 or later")
    if options.expected_version is not None and not re.fullmatch(
        rf"{options.expected_major}\.[0-9]+", options.expected_version
    ):
        parser.error("--expected-version must be major.minor and agree with --expected-major")
    directory = None
    if options.pg_bin is not None:
        try:
            directory = options.pg_bin.resolve(strict=True)
            available = directory.is_dir()
        except (OSError, RuntimeError):
            available = False
        if not available:
            print("--pg-bin is not an available directory.", file=sys.stderr)
            print("Logical recovery drill prerequisites not met; no database was opened.", file=sys.stderr)
            return 1
    versions, issues = check_tools(directory, options.expected_major, options.expected_version)
    if issues:
        for issue in issues:
            print(issue, file=sys.stderr)
        if versions:
            partial = ", ".join(f"{tool} {version}" for tool, version in versions.items())
            print(f"Matching client versions found (incomplete set): {partial}", file=sys.stderr)
        print("Logical recovery drill prerequisites not met; no database was opened.", file=sys.stderr)
        return 1
    print(", ".join(f"{tool} {version}" for tool, version in versions.items()))
    print("Client version checks passed only. Backup and restore were not run.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
