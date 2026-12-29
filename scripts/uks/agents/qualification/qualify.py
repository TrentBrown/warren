"""Operator qualification only. Never expose this command as an agent tool."""

import argparse
import json
import os
import secrets
import subprocess as sp
import sys
import tempfile
from contextlib import closing
from pathlib import Path

sys.path[:0] = [
    str(Path(__file__).resolve().parent),
    str(Path(__file__).resolve().parents[1]),
]
from codex_controller import own, request
from codex_history import replay
from exercise import BEFORE
from host import run_turn
from isolation import Local
from ledger import Ledger
from remote_browser import Pair
from transport import Driver
from wire import require

from workspace import Workspace


def socket_directory():
    # Linux sun_path is 108 bytes. Managed runner TMPDIR can exceed that alone.
    return tempfile.TemporaryDirectory(dir="/tmp", prefix="warren-")


def fixture(path):
    path.mkdir()
    (path / "index.html").write_bytes(BEFORE)

    def git(*args):
        return (
            sp.check_output(
                ["git", "-c", "core.hooksPath=/dev/null", *args],
                cwd=path,
                env={
                    "PATH": os.environ["PATH"],
                    "GIT_CONFIG_GLOBAL": "/dev/null",
                    "GIT_CONFIG_NOSYSTEM": "1",
                },
                stderr=sp.DEVNULL,
                timeout=10,
            )
            .decode()
            .strip()
        )

    git("init", "-q", "-b", "main")
    git("add", "index.html")
    git(
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=fixture@example.invalid",
        "commit",
        "-qm",
        "Qualification",
    )
    return git("rev-parse", "HEAD")


def verify_source(row):
    repo = Path(row["repo"])
    page = repo / "index.html"
    require({p.name for p in repo.iterdir()} == {".git", "index.html"})
    require(page.is_file() and not page.is_symlink() and page.read_bytes() == BEFORE)
    ws = Workspace(row)
    require(ws.git("rev-parse", "HEAD").strip().decode() == row["base"])
    require(ws.git("symbolic-ref", "HEAD").strip() == b"refs/heads/main")
    require(not ws.git("status", "--porcelain"))


def qualify(store, base, target, binary, confirm):
    driver = Driver(store, target)
    job = request(store, secrets.token_hex(16), base)
    target.bind(job, lambda: not store.get(job)["stop"])
    print("Assignment", job, flush=True)
    with own(store, job, driver) as owner:
        try:
            owner.start({"total": 1, "codex": 1})
            with socket_directory() as directory:
                proof = run_turn(owner, binary, Path(directory))

            def authorize(step, assigned, checked):
                require(driver.clean_exit and confirm(step, assigned, checked) is True)
                verify_source(store.get(job))
                return True

            result = owner.deliver(authorize)
            events = [
                e["event"] for e in replay(store.root, store.project, store.repo, job)
            ]
            require(events[-2:] == ["removed", "delivered"])
            return dict(result, proof=proof, events=events)
        except BaseException:
            row = store.get(job)
            if row["reserved"] and row["state"] not in (
                "cleanup-required",
                "account-check",
                "publishing",
            ):
                owner.reconcile()
            raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--state", type=Path, required=True)
    parser.add_argument("--codex", type=Path, required=True)
    parser.add_argument("--local-browser", type=Path)
    parser.add_argument("--local-executor", type=Path)
    parser.add_argument("--browser-profile", type=Path)
    parser.add_argument("--uks-profile", type=Path)
    parser.add_argument(
        "--confirm-synthetic-release", action="store_true", required=True
    )
    args = parser.parse_args()
    os.umask(0o077)
    require(
        args.state.is_absolute() and args.codex.is_absolute() and args.codex.is_file()
    )
    args.state.mkdir(mode=0o700, exist_ok=True)
    require(
        args.state.lstat().st_uid == os.getuid()
        and not args.state.lstat().st_mode & 0o077
    )
    if args.uks_profile:
        require(
            args.browser_profile and not args.local_browser and not args.local_executor
        )
        target = Pair(args.uks_profile, args.browser_profile, args.state)
    else:
        require(not args.browser_profile)
        for path in (args.local_browser, args.local_executor):
            require(path and path.is_absolute() and path.is_file())
    repo = args.state / secrets.token_hex(12)
    base = fixture(repo)
    store = Ledger(args.state, "qualification", repo)
    print("Fixture", repo, flush=True)
    with closing(store.db), socket_directory() as folder:
        if not args.uks_profile:
            target = Local(Path(folder), args.local_executor, args.local_browser)

        def confirm(step, job, proof):
            return (
                args.confirm_synthetic_release
                and step in ("CLOSED", "RELEASE")
                and proof.check_exit == 0
            )

        data = qualify(store, base, target, args.codex, confirm)
        if args.uks_profile:
            data["operator_checks"] = target.p["verified"]
            data["image"] = target.p["image"]
            data["browser"] = target.receipt()
        print(json.dumps(dict(mode="uks" if args.uks_profile else "local", **data)))


def stop(kind, error, traceback):
    # No arguments, provider frames or kubeconfig values in operator diagnostics.
    print(
        f"Qualification stopped ({kind.__name__}). Check the ledger and reconcile before reuse.",
        file=sys.stderr,
    )


if __name__ == "__main__":
    sys.excepthook = stop
    main()
