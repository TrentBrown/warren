"""Trusted host API. One serialized owner per assignment. No live driver by default."""

import fcntl
import secrets
import sqlite3
from contextlib import contextmanager
from dataclasses import dataclass

from codex_history import emit, opaque, setup
from ledger import FINAL
from wire import REPORT, Refused, decode, require
from workspace import Workspace

PROFILE = "warren-codex-controller-v1"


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


def request(ledger, request_id, base):
    """The caller supplies a random idempotency key, never a prompt."""
    opaque(request_id)
    with ledger.transaction():
        setup(ledger.db)
        job = ledger.request("codex", base, PROFILE)["id"]
        try:
            ledger.db.execute(
                """INSERT INTO codex_bindings(job,project,repo,request,stage)
                   VALUES(?,?,?,?,'new')""",
                (job, ledger.project, ledger.repo, request_id),
            )
        except sqlite3.IntegrityError:
            raise Refused("Request already exists") from None
        emit(ledger.db, job, "requested")
    return job


@contextmanager
def own(ledger, job, driver):
    """Use the manual operator's lock name. Lost owners do not imply worker death."""
    ledger.get(job)
    with (ledger.root / (job + ".lock")).open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        owner = Controller(ledger, job, driver, lock)
        owner.binding()
        yield owner


class Controller:
    def __init__(self, ledger, job, driver, lock):
        self.store = ledger
        self.job = job
        self.driver = driver
        self.lock = lock
        self.active = None

    def binding(self):
        require(not self.lock.closed)
        row = self.store.get(self.job)
        item = self.store.db.execute(
            "SELECT * FROM codex_bindings WHERE job=? AND project=? AND repo=?",
            (self.job, row["project"], row["repo"]),
        ).fetchone()
        require(item and row["provider"] == "codex")
        return dict(item)

    def event(self, kind, client=None):
        emit(self.store.db, self.job, kind, client)

    def move(self, stage):
        self.store.db.execute("UPDATE codex_bindings SET stage=? WHERE job=?", (stage, self.job))

    def start(self, limits):
        require(self.binding()["stage"] == "new")
        require(self.store.get(self.job)["state"] == "pending")
        for key in ("total", "codex"):
            require(type(limits[key]) is int and limits[key] > 0)
        payload = Workspace(self.store.get(self.job)).snapshot()
        self.store.reserve(self.job, limits, PROFILE)
        self.event("reserved")
        require(not self.store.get(self.job)["stop"])
        uid = opaque(self.driver.provision(self.job, payload))
        # Persist the generation before further remote calls, even on cancellation.
        with self.store.transaction():
            self.store.db.execute(
                "UPDATE codex_bindings SET generation=? WHERE job=?", (uid, self.job)
            )
            self.store.phase(self.job, "provisioning", uid)
        require(self.driver.identity(self.job) == uid)
        with self.store.transaction():
            require(not self.store.get(self.job)["stop"])
            self.store.phase(self.job, "interactive")
            self.move("idle")
            self.event("ready")

    def live(self, stage):
        binding = self.binding()
        row = self.store.get(self.job)
        require(binding["stage"] == stage and row["profile"] == PROFILE)
        require(row["state"] == "interactive" and row["reserved"] and not row["stop"])
        require(
            row["uid"]
            and row["uid"] == binding["generation"]
            and self.driver.identity(self.job) == row["uid"]
        )
        require(not self.store.get(self.job)["stop"])
        return row["uid"]

    def attach(self, client):
        from codex_protocol import Connection

        require(client in ("t3", "direct") and self.active is None)
        uid = self.live("idle")
        token = secrets.token_hex(16)
        with self.store.transaction():
            last = self.binding()["client"]
            require(not self.store.get(self.job)["stop"])
            self.store.db.execute(
                "UPDATE codex_bindings SET client=?,attachment=? WHERE job=?",
                (client, token, self.job),
            )
            if last and last != client:
                self.event("handoff", client)
            self.event("attached", client)
        self.active = Connection(self, client, uid, token)
        return self.active

    def _remove(self):
        self.binding()
        row = self.store.get(self.job)
        require(row["reserved"] and row["profile"] == PROFILE)
        self.store.phase(self.job, "cleanup-required")
        self.event("removing")
        # A missing uid means provision may have crashed. Driver must reconcile
        # by immutable job identity and return proof for the original generation.
        receipt = self.driver.remove(self.job, row["uid"])
        require(isinstance(receipt, Removal) and opaque(receipt.uid))
        require(row["uid"] is None or receipt.uid == row["uid"])
        require(receipt.worker_absent is True and receipt.processes_gone is True)
        with self.store.transaction():
            self.store.phase(self.job, "account-check", receipt.uid)
            self.event("removed")

    def reconcile(self):
        """Explicit terminal recovery only. Never retry checks, adoption or publication."""
        self.binding()
        row = self.store.get(self.job)
        require(row["reserved"] and row["profile"] == PROFILE)
        if row["state"] not in ("account-check", "publishing"):
            self._remove()
        self._finish(None, True)

    def _finish(self, result, pending):
        self.binding()
        self.store.finish(self.job, result, pending)
        row = self.store.get(self.job)
        require(row["state"] in FINAL)
        self.event("delivered" if row["state"] == "complete" else row["state"])

    def deliver(self, confirm):
        require(self.active is None and self.binding()["thread"])
        require(
            self.store.db.execute(
                "SELECT 1 FROM codex_history WHERE job=? AND event='completed'", (self.job,)
            ).fetchone()
        )
        uid = self.live("idle")
        self.store.phase(self.job, "checking")
        self.event("checking")
        # If an operation throws, the operator must explicitly reconcile.
        try:
            require(not self.store.get(self.job)["stop"])
            proof = self.driver.check(self.job, uid)
            require(isinstance(proof, Checked) and proof.uid == uid)
            require(type(proof.check_exit) is int and proof.check_exit == 0)
            require(type(proof.snapshot) is bytes and self.driver.identity(self.job) == uid)
            ws = Workspace(self.store.get(self.job))
            ws.snapshot()
            files = decode(proof.snapshot)
            files.pop(REPORT, None)
            require(ws.tree(files) == proof.tree)
            self.event("checked")
        finally:
            self._remove()
        return self._publish(ws, proof, confirm)

    def _publish(self, ws, proof, confirm):
        result = None
        pending = True
        try:
            require(confirm("CLOSED", self.job, proof) is True)
            pending = False
            require(not self.store.get(self.job)["stop"])
            require(confirm("RELEASE", self.job, proof) is True)
            data = ws.publish(proof.snapshot, lambda: self.store.release(self.job))
            branch = data["branch"]
            commit = data["commit"]
            require(ws.git("rev-parse", branch).strip().decode() == commit)
            require(ws.git("rev-parse", branch + "^{tree}").strip().decode() == proof.tree)
            if commit != ws.base:
                parents = ws.git("rev-list", "--parents", "-n1", commit).decode().split()
                require(parents == [commit, ws.base])
            result = dict(data, check_exit=proof.check_exit, tree=proof.tree)
        finally:
            self._finish(result, pending)
        return result
