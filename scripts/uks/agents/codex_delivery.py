"""Bind trusted check evidence and Git publication to the same job and tree."""

from dataclasses import dataclass

from codex_history import opaque
from wire import REPORT, decode, require
from workspace import Workspace


@dataclass(frozen=True)
class Checked:
    uid: str
    snapshot: bytes
    tree: str
    check_exit: int


@dataclass(frozen=True)
class Removal:
    uid: str
    worker_absent: bool
    processes_gone: bool


@dataclass(frozen=True)
class NeverCreated:
    """Driver has fenced creation and proven it never started for this job."""

    job: str


def removed_uid(job, uid, receipt):
    if isinstance(receipt, NeverCreated):
        require(uid is None and receipt.job == job)
        return None
    require(isinstance(receipt, Removal) and opaque(receipt.uid))
    require(uid is None or receipt.uid == uid)
    require(receipt.worker_absent is True and receipt.processes_gone is True)
    return receipt.uid


def checked_workspace(row, proof):
    ws = Workspace(row)
    ws.snapshot()
    files = decode(proof.snapshot)
    files.pop(REPORT, None)
    require(ws.tree(files) == proof.tree)
    return ws


def publish(ws, proof, release, verify_source=None):
    def before_ref():
        # Git preparation may outlast the operator's decision. Keep the
        # ledger cancellation check last, immediately before update-ref.
        if verify_source is not None:
            verify_source()
        release()

    data = ws.publish(proof.snapshot, before_ref)
    branch = data["branch"]
    commit = data["commit"]
    require(ws.git("rev-parse", branch).strip().decode() == commit)
    require(ws.git("rev-parse", branch + "^{tree}").strip().decode() == proof.tree)
    if commit != ws.base:
        parents = ws.git("rev-list", "--parents", "-n1", commit).decode().split()
        require(parents == [commit, ws.base])
    # A concurrent edit during ref creation leaves an ambiguous branch
    # for manual recovery. Do not report it as a successful delivery.
    if verify_source is not None:
        verify_source()
    return dict(data, check_exit=proof.check_exit, tree=proof.tree)
