"""Prepare the exact new disposable repository without inheriting Git configuration."""

import os
import subprocess
import sys
from pathlib import Path

A = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(A / "qualification"), str(A)]
from exercise import BEFORE
from supervised.pilot import BASE
from wire import require


def prepare(repo):
    repo.mkdir(mode=0o700)
    date = "2027-01-01T00:00:00Z"
    env = dict(
        PATH="/usr/bin:/bin",
        GIT_CONFIG_GLOBAL="/dev/null",
        GIT_CONFIG_NOSYSTEM="1",
        GIT_AUTHOR_DATE=date,
        GIT_COMMITTER_DATE=date,
        GIT_AUTHOR_NAME="Fixture",
        GIT_COMMITTER_NAME="Fixture",
        GIT_AUTHOR_EMAIL="fixture@example.invalid",
        GIT_COMMITTER_EMAIL="fixture@example.invalid",
    )

    def git(*args):
        return subprocess.check_output(
            ["git", "-c", "core.hooksPath=/dev/null", *args],
            cwd=repo,
            env=env,
            timeout=10,
        )

    git("init", "-q", "-b", "main")
    (repo / "index.html").write_bytes(BEFORE)
    git("add", "index.html")
    git("commit", "-qm", "Disposable button fixture")
    require(git("rev-parse", "HEAD").decode().strip() == BASE)


if __name__ == "__main__":
    os.umask(0o077)
    (target,) = sys.argv[1:]
    prepare(Path(target))
    print(BASE)
