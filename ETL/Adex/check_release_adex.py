"""Exercise the release workflow with a disposable local origin only."""
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from release_adex import git, next_version, release, VERSION


class ReleaseTests(unittest.TestCase):
    def test_numeric_increments(self):
        for current, kind, expected in [
            ("7.0", "patch", "7.0.1"),
            ("7.0.9", "patch", "7.0.10"),
            ("7.0.3", "minor", "7.1"),
            ("7.9", "minor", "7.10"),
            ("7.10.2", "major", "8.0"),
        ]:
            self.assertEqual(next_version(current, kind), expected)
        with self.assertRaises(ValueError):
            next_version("invalid", "patch")

    def test_release_to_local_origin(self):
        with TemporaryDirectory() as tmp:
            preview = Path(tmp)
            repo, origin = preview / "portal", preview / "origin.git"
            git(preview, "init", "--bare", "-b", "main", str(origin))
            git(preview, "init", "-b", "main", str(repo))
            git(repo, "config", "user.name", "Local Test")
            git(repo, "config", "user.email", "test@example.invalid")
            git(repo, "config", "commit.gpgsign", "false")
            git(repo, "remote", "add", "origin", str(origin))
            reader = repo / "adex/ui_version.py"
            reader.parent.mkdir()
            reader.write_text('UI_RELEASE = "7.0"\n', "ascii")
            git(repo, "add", "adex")
            git(repo, "commit", "-m", "Initial release")
            git(repo, "push", "-u", "origin", "main")
            for _ in range(2):
                self.assertEqual(release(repo, preview, "minor"), "7.1")
            self.assertFalse((repo / VERSION).exists())
            reader.write_bytes((Path(__file__).parent / "preview_8850/ui_version.py").read_bytes())
            git(repo, "add", "adex")
            with self.assertRaisesRegex(ValueError, "Prepare and test"):
                release(repo, preview, "patch", publish=True)
            self.assertEqual(release(repo, preview, "minor", publish=True), "7.1")
            self.assertEqual(git(origin, "show", "main:" + VERSION), "7.1")
            self.assertEqual(release(repo, preview, "patch"), "7.1.1")
            with self.assertRaisesRegex(ValueError, "Stage only"):
                release(repo, preview, "patch", publish=True)
            self.assertEqual(git(origin, "rev-list", "--count", "main"), "2")
            (repo / "adex/fix.txt").write_text("fix\n", "ascii")
            git(repo, "add", "adex")
            self.assertEqual(release(repo, preview, "patch", publish=True), "7.1.1")
            self.assertEqual(git(origin, "show", "main:" + VERSION), "7.1.1")
