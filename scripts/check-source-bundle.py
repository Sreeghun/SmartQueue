#!/usr/bin/env python3
"""Check a receipt and Git prerequisites without importing or changing refs."""

import argparse
import hashlib
import os
import re
import subprocess
import sys
from pathlib import Path


def git_bundle(repo, mode, bundle, *, quiet=False):
    env = {name: value for name, value in os.environ.items() if not name.startswith("GIT_")}
    env["GIT_TERMINAL_PROMPT"] = "0"
    env["GIT_ALLOW_PROTOCOL"] = ""  # Never use a transport to fill a missing prerequisite.
    return subprocess.run(
        ["git", "-C", str(repo), "bundle", mode, *(["--quiet"] if quiet else []), str(bundle)],
        env=env, stdin=subprocess.DEVNULL, capture_output=True, timeout=30, check=False,
    )


def check(bundle, repo, size, digest, ref, tip):
    # Resolve to a local file. No remote or special pathname is passed to Git.
    bundle = bundle.resolve(strict=True)
    if not bundle.is_file():
        raise ValueError("Bundle must be a local regular file.")
    with bundle.open("rb") as contents:
        if os.fstat(contents.fileno()).st_size != size:
            raise ValueError("Bundle byte count differs from the receipt.")
        if hashlib.file_digest(contents, "sha256").hexdigest() != digest:
            raise ValueError("Bundle SHA-256 differs from the receipt.")

    heads = git_bundle(repo, "list-heads", bundle)
    if heads.returncode or heads.stdout.splitlines() != [f"{tip} {ref}".encode("utf-8")]:
        raise ValueError("Bundle must advertise exactly the receipt's branch and tip.")
    if git_bundle(repo, "verify", bundle, quiet=True).returncode:
        raise ValueError("Git bundle verification failed in the supplied prerequisite repository.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle", type=Path)
    parser.add_argument("--verification-repo", type=Path, required=True)
    parser.add_argument("--bytes", type=int, required=True)
    parser.add_argument("--sha256", required=True)
    parser.add_argument("--ref", required=True)
    parser.add_argument("--tip", required=True)
    args = parser.parse_args()
    if (args.bytes <= 0 or not re.fullmatch(r"[0-9a-f]{64}", args.sha256)
            or not re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}", args.tip)
            or not args.ref.startswith("refs/heads/") or any(char.isspace() for char in args.ref)):
        parser.error("Expected positive bytes, full lowercase hashes and a full branch ref.")
    try:
        check(args.bundle, args.verification_repo, args.bytes, args.sha256, args.ref, args.tip)
    except ValueError as error:
        print(error, file=sys.stderr)
        return 1
    except (OSError, RuntimeError, subprocess.SubprocessError):
        print("Unable to read the local bundle or run Git verification.", file=sys.stderr)
        return 1
    print("Receipt and Git prerequisites passed. No bundle was imported and no refs were changed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
