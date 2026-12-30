"""Operator qualification only. Never expose this command as an agent tool."""

import argparse
import json
import os
import secrets
import subprocess as sp
import sys
import tempfile
from collections.abc import Callable
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path

sys.path[:0] = [
    str(Path(__file__).resolve().parent),
    str(Path(__file__).resolve().parents[1]),
]
from codex_controller import own, request
from codex_history import replay
from exercise import BEFORE
from host import run_turn
from ledger import Ledger
from qualification_profile import operator_checks
from targets import Local, Remote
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


@dataclass(frozen=True, kw_only=True)
class Approval:
    confirm: Callable
    consent: bool = False


def qualify(store, base, target, binary, approval: Approval):
    require(approval.consent is True and callable(approval.confirm))
    driver = Driver(store, target)
    # Retain only the allowlisted operator facts, never the profile or kubeconfig.
    if isinstance(target, Remote):
        evidence = {
            "image": target.p["image"],
            "operator_checks": operator_checks(target.p),
        }
    else:
        evidence = {"image": target.image}
    job = request(store, secrets.token_hex(16), base)
    target.bind(job, lambda: not store.get(job)["stop"])
    print("Assignment", job, flush=True)
    decisions = []
    approval_started = False
    with own(store, job, driver) as owner:
        try:
            owner.start({"total": 1, "codex": 1})
            with socket_directory() as directory:
                proof = run_turn(owner, binary, Path(directory))

            def authorize(step, assigned, checked):
                nonlocal approval_started
                approval_started = True
                require(assigned == job and checked.uid == driver.uid)
                require(driver.clean_exit and driver.browser_checked)
                require(approval.confirm(step, assigned, checked) is True)
                decisions.append(step)
                verify_source(store.get(job))
                return True

            result = owner.deliver(
                authorize, verify_source=lambda: verify_source(store.get(job))
            )
            events = [
                e["event"] for e in replay(store.root, store.project, store.repo, job)
            ]
            require(events[-2:] == ["removed", "delivered"])
            require(decisions == ["CLOSED", "RELEASE"])
            require(result == store.result(job) and result["base"] == base)
            require(result["branch"] == "refs/heads/warren/" + job)
            require(result["commit"] != base)
            return dict(
                result,
                proof=proof,
                events=events,
                decisions=decisions,
                consent=True,
                job=job,
                browser_checks=["turn", "independent"],
                transport_closed=driver.closed,
                **evidence,
            )
        except BaseException:
            row = store.get(job)
            # Before approval, account-check proves removal but no result.
            # Reconcile as failed with the account check still outstanding.
            held = row["state"] in ("cleanup-required", "publishing")
            if row["reserved"] and not approval_started and not held:
                owner.reconcile()
            raise


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--state", type=Path, required=True)
    parser.add_argument("--codex", type=Path, required=True)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument(
        "--local-image", help="Combined local Docker image ID (sha256:...)"
    )
    mode.add_argument("--uks-profile", type=Path)
    parser.add_argument(
        "--confirm-synthetic-release",
        action="store_true",
        required=True,
        help="Accept Chromium with its internal sandbox disabled inside this worker "
        "for the fixed fixture and authorize only its checked local Git result after cleanup.",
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
    target = Remote(args.uks_profile) if args.uks_profile else Local(args.local_image)
    repo = args.state / secrets.token_hex(12)
    base = fixture(repo)
    store = Ledger(args.state, "qualification", repo)
    print("Fixture", repo, flush=True)
    with closing(store.db):

        def confirm(step, job, proof):
            return step in ("CLOSED", "RELEASE") and proof.check_exit == 0

        approval = Approval(confirm=confirm, consent=args.confirm_synthetic_release)
        data = qualify(store, base, target, args.codex, approval)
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
