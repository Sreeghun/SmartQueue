"""Verify preflight against only throwaway synthetic local Git repositories."""

import hashlib
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("check-source-bundle.py")


class SourceBundleTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.base = root / "verification"
        source = root / "source"
        self.git(root, "init", "-q", "-b", "main", str(source))
        self.commit(source)
        self.git(source, "branch", "base")
        self.git(root, "clone", "-q", "--branch", "base", str(source), str(self.base))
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
            "ref": "refs/heads/main", "tip": self.tip,
        }
        options.update(override)
        argv = [sys.executable, str(SCRIPT), str(self.bundle)]
        for key, value in options.items():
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

    def test_rejects_missing_prerequisite_despite_exact_receipt(self):
        empty = self.base.with_name("empty")
        self.git(self.base.parent, "init", "-q", str(empty))
        result = self.run_check(**{"verification-repo": empty})
        self.assertEqual(result.returncode, 1)
        self.assertIn("Git bundle verification failed", result.stderr)
        self.assertEqual(result.stdout, "")


if __name__ == "__main__":
    unittest.main()
