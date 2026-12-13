"""Verify preflight against only throwaway synthetic local Git repositories."""

import hashlib
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("check-source-bundle.py")
RECOVERY_REF = "refs/winterfell-recovery/fixture"


class SourceBundleTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.base = root / "verification"
        source = self.source = root / "source"
        self.git(root, "init", "-q", "-b", "main", str(source))
        self.commit(source)
        self.git(source, "branch", "base")
        self.git(root, "clone", "-q", "--branch", "base", str(source), str(self.base))
        self.git(self.base, "remote", "remove", "origin")
        self.base_tip = self.git(self.base, "rev-parse", "HEAD").strip()
        (source / "fixture.txt").write_text("restored synthetic content\n", encoding="utf-8")
        self.git(source, "add", "fixture.txt")
        self.commit(source)
        self.bundle = root / "source.bundle"
        self.git(source, "bundle", "create", str(self.bundle), "main", "^base")
        self.tip = self.git(source, "rev-parse", "main").strip()
        payload = self.bundle.read_bytes()
        self.size = len(payload)
        self.hash = hashlib.sha256(payload).hexdigest()

    def git(self, repo, *args):
        return subprocess.check_output(
            ["git", "-C", str(repo), *args], text=True, stderr=subprocess.DEVNULL,
        )

    def commit(self, repo):
        self.git(repo, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.com",
                 "commit", "-q", "--no-gpg-sign", "--allow-empty", "-m", "synthetic")

    def run_check(self, **override):
        options = {
            "verification-repo": self.base, "bytes": self.size, "sha256": self.hash,
            "ref": "refs/heads/main", "tip": self.tip, "prerequisite": self.base_tip,
        }
        options.update(override)
        argv = [sys.executable, str(SCRIPT), str(self.bundle)]
        for key, value in options.items():
            if value is not None:
                argv.extend(["--" + key, str(value)])
        return subprocess.run(argv, capture_output=True, text=True, check=False, timeout=10)

    def test_passes_with_exact_receipt_and_prerequisite_without_import(self):
        refs = self.git(self.base, "show-ref")
        result = self.run_check()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("No bundle was imported", result.stdout)
        self.assertEqual(self.git(self.base, "show-ref"), refs)
        with self.assertRaises(subprocess.CalledProcessError):
            self.git(self.base, "cat-file", "-t", self.tip)

    def test_rejects_wrong_size_hash_ref_and_tip(self):
        for override, message in (
            ({"bytes": self.size + 1}, "byte count"),
            ({"sha256": "f" * 64}, "SHA-256"),
            ({"ref": "refs/heads/other"}, "advertise"),
            ({"tip": "f" * 40}, "advertise"),
        ):
            with self.subTest(override=override):
                result = self.run_check(**override)
                self.assertEqual(result.returncode, 1)
                self.assertIn(message, result.stderr)
                self.assertEqual(result.stdout, "")

    def import_fixture_after_verification(self):
        result = self.run_check()
        self.assertEqual(result.returncode, 0, result.stderr)
        current_tip = self.git(self.base, "rev-parse", "HEAD").strip()
        self.git(self.base, "-c", "protocol.file.allow=always", "fetch",
                 "--no-tags", "--no-write-fetch-head", str(self.bundle),
                 f"refs/heads/main:{RECOVERY_REF}")
        self.assertEqual(self.git(self.base, "rev-parse", RECOVERY_REF).strip(), self.tip)
        self.assertEqual(self.git(self.base, "rev-parse", "HEAD").strip(), current_tip)
        self.git(self.base, "merge-base", "--is-ancestor", self.base_tip, RECOVERY_REF)

    def test_fast_forwards_only_to_exact_recovered_tip_in_disposable_checkout(self):
        unrelated = self.base / "untracked.txt"
        unrelated.write_text("keep this local synthetic note", encoding="utf-8")
        self.import_fixture_after_verification()
        self.assertFalse((self.base / "fixture.txt").exists())
        self.git(self.base, "merge", "--ff-only", RECOVERY_REF)
        self.assertEqual(self.git(self.base, "rev-parse", "HEAD").strip(), self.tip)
        self.assertEqual(self.git(self.base, "rev-parse", "HEAD^").strip(), self.base_tip)
        self.assertEqual((self.base / "fixture.txt").read_text(encoding="utf-8"),
                         "restored synthetic content\n")
        self.assertEqual(unrelated.read_text(encoding="utf-8"), "keep this local synthetic note")

    def test_divergent_checkout_refuses_fast_forward_and_keeps_both_tips(self):
        (self.base / "local.txt").write_text("synthetic local commit", encoding="utf-8")
        self.git(self.base, "add", "local.txt")
        self.commit(self.base)
        local_tip = self.git(self.base, "rev-parse", "HEAD").strip()
        self.import_fixture_after_verification()
        with self.assertRaises(subprocess.CalledProcessError):
            self.git(self.base, "merge", "--ff-only", RECOVERY_REF)
        self.assertEqual(self.git(self.base, "rev-parse", "HEAD").strip(), local_tip)
        self.assertEqual(self.git(self.base, "rev-parse", RECOVERY_REF).strip(), self.tip)
        self.assertEqual(self.git(self.base, "merge-base", local_tip, RECOVERY_REF).strip(), self.base_tip)
        self.assertEqual((self.base / "local.txt").read_text(encoding="utf-8"), "synthetic local commit")
        self.assertFalse((self.base / "fixture.txt").exists())
        self.assertEqual(self.git(self.base, "status", "--porcelain"), "")

    def test_receipt_preflight_does_not_certify_an_incomplete_pack(self):
        # Simulate a handoff assembled from an already incomplete local copy.
        # A receipt computed afterward agrees with those bytes and their intact header.
        payload = self.bundle.read_bytes()[:-20]
        self.bundle.write_bytes(payload)
        result = self.run_check(bytes=len(payload), sha256=hashlib.sha256(payload).hexdigest())
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("No bundle was imported", result.stdout)

        refs = self.git(self.base, "show-ref")
        head = self.git(self.base, "rev-parse", "HEAD")
        with self.assertRaises(subprocess.CalledProcessError):
            self.git(self.base, "-c", "protocol.file.allow=always", "fetch",
                     "--no-tags", "--no-write-fetch-head", str(self.bundle),
                     f"refs/heads/main:{RECOVERY_REF}")
        self.assertEqual(self.git(self.base, "show-ref"), refs)
        self.assertEqual(self.git(self.base, "rev-parse", "HEAD"), head)
        self.assertEqual(self.git(self.base, "status", "--porcelain"), "")
        self.assertFalse((self.base / "fixture.txt").exists())

    def test_v3_bundle_checks_the_same_exact_prerequisite(self):
        self.bundle = self.bundle.with_name("source-v3.bundle")
        self.git(self.source, "bundle", "create", "--version=3", str(self.bundle), "main", "^base")
        payload = self.bundle.read_bytes()
        result = self.run_check(bytes=len(payload), sha256=hashlib.sha256(payload).hexdigest())
        self.assertEqual(result.returncode, 0, result.stderr)
        legacy = self.run_check(bytes=len(payload), sha256=hashlib.sha256(payload).hexdigest(),
                                prerequisite=None)
        self.assertEqual(legacy.returncode, 0, legacy.stderr)

    def test_legacy_receipt_keeps_the_same_header_limit(self):
        subject = self.source.parent / "long-subject.txt"
        subject.write_text("synthetic long review note " + "x" * 65536 + "\n", encoding="utf-8")
        self.git(self.source, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.com",
                 "commit", "-q", "--no-gpg-sign", "--allow-empty", "-F", str(subject))
        self.git(self.source, "branch", "long-subject-base")
        self.commit(self.source)
        self.bundle = self.bundle.with_name("source-large-header.bundle")
        self.git(self.source, "bundle", "create", "--version=3", str(self.bundle),
                 "main", "^long-subject-base")
        payload = self.bundle.read_bytes()
        self.assertGreater(payload.index(b"\n\n"), 65536)
        result = self.run_check(bytes=len(payload), sha256=hashlib.sha256(payload).hexdigest(),
                                tip=self.git(self.source, "rev-parse", "HEAD").strip(),
                                prerequisite=None, **{"verification-repo": self.source})
        self.assertEqual(result.returncode, 1)
        self.assertIn("header is missing or exceeds 64 KiB", result.stderr)
        self.assertEqual(result.stdout, "")

    def test_rejects_wrong_receipt_base_even_when_both_commits_are_available(self):
        self.commit(self.base)
        other_existing_commit = self.git(self.base, "rev-parse", "HEAD").strip()
        self.assertNotEqual(other_existing_commit, self.base_tip)
        # Git knows its own prerequisite in this clone, so verification
        # alone would not detect the receipt's mistaken prerequisite.
        self.git(self.base, "bundle", "verify", str(self.bundle))
        result = self.run_check(prerequisite=other_existing_commit)
        self.assertEqual(result.returncode, 1)
        self.assertIn("exactly the receipt's prerequisite commit", result.stderr)
        self.assertEqual(result.stdout, "")

    def test_rejects_missing_prerequisite_despite_exact_receipt(self):
        empty = self.base.with_name("empty")
        self.git(self.base.parent, "init", "-q", str(empty))
        result = self.run_check(**{"verification-repo": empty})
        self.assertEqual(result.returncode, 1)
        self.assertIn("Git bundle verification failed", result.stderr)
        self.assertEqual(result.stdout, "")


if __name__ == "__main__":
    unittest.main()
