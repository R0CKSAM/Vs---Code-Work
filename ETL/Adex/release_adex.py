"""Prepare an Adex version locally or publish the explicitly staged Adex changes."""
import argparse
from pathlib import Path
import re
import subprocess

HERE = Path(__file__).resolve().parent
PORTAL = HERE.parents[1] / "vetorptdashboard"
VERSION = "adex/VERSION"


def next_version(current, kind):
    if not re.fullmatch(r"\d+\.\d+(?:\.\d+)?", current):
        raise ValueError("Invalid Adex version: " + current)
    major, minor, *patch = map(int, current.split("."))
    if kind == "major":
        return f"{major + 1}.0"
    if kind == "minor":
        return f"{major}.{minor + 1}"
    if kind == "patch":
        return f"{major}.{minor}.{(patch or [0])[0] + 1}"
    raise ValueError("Expected patch, minor or major.")


def git(repo, *args):
    return subprocess.check_output(["git", *args], cwd=repo, text=True, encoding="utf-8").strip()


def release(repo, preview, kind, publish=False):
    # Calculate from the last pushed release. Repeating preparation never increments twice.
    if publish:
        git(repo, "fetch", "origin", "refs/heads/main:refs/remotes/origin/main")
    base = git(repo, "rev-parse", "origin/main")
    if git(repo, "ls-tree", "--name-only", base, "--", VERSION):
        current = git(repo, "show", f"{base}:{VERSION}")
    else:
        # Bootstrap from v7.0, the last release with a hard-coded version.
        if 'UI_RELEASE = "7.0"' not in git(repo, "show", f"{base}:adex/ui_version.py"):
            raise ValueError("Cannot determine the last Adex release.")
        current = "7.0"
    version = next_version(current, kind)
    if not publish:
        (preview / "VERSION").write_text(version + "\n", encoding="ascii")
        return version

    if git(repo, "branch", "--show-current") != "main" or git(repo, "rev-parse", "HEAD") != base:
        raise ValueError("Review local and remote main before publishing. Retry a rejected push without bumping again.")
    if (preview / "VERSION").read_text("ascii").strip() != version:
        raise ValueError(f"Prepare and test v{version} locally first.")
    files = git(repo, "diff", "--cached", "--name-only", "--no-renames").splitlines()
    if not set(files) - {VERSION} or any(not f.startswith("adex/") for f in files):
        raise ValueError("Stage only the reviewed Adex changes in the production repository.")
    if git(repo, "diff", "--name-only", "--", "adex"):
        raise ValueError("Review unstaged Adex changes before publishing.")
    if '"VERSION"' not in git(repo, "show", ":adex/ui_version.py"):
        raise ValueError("Stage the Adex version reader before the first automated release.")
    target = repo / VERSION
    if target.exists() and target.read_text("ascii").strip() not in (current, version):
        raise ValueError("Unexpected version in the production checkout.")
    target.write_text(version + "\n", encoding="ascii")
    git(repo, "add", "--", VERSION)
    git(repo, "diff", "--cached", "--check")
    git(repo, "commit", "-m", f"Release Adex v{version}")
    git(repo, "push", "origin", "main:main")
    return version


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("kind", choices=("patch", "minor", "major"), nargs="?", default="patch")
    parser.add_argument("--publish", action="store_true", help="Commit and push the reviewed Adex release to production.")
    args = parser.parse_args()
    try:
        version = release(PORTAL, HERE / "preview_8850", args.kind, args.publish)
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        parser.error(str(error))
    print("Published" if args.publish else "Prepared locally", "Adex v" + version)
