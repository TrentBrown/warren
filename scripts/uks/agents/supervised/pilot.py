"""Trusted operator only. The client cannot supply inputs or callbacks."""

import hashlib
import json
import os
import secrets
from contextlib import contextmanager, suppress
from pathlib import Path

from assignment.channel import Host, listen
from assignment.operator import Admission, execute
from qualify import verify_source
from restricted import RestrictedRemote
from transport import Driver
from wire import Refused, require

from .session import authenticated

BASE = "cfe3f18009d738cb4eb40b92f79d79a8b1aed707"
PROMPT = (
    "Change only index.html. Replace the button's initial label pending with ready. "
    "Preserve its click behavior, formatting and final newline. Verify that clicking "
    "still changes the label to 42. Do not commit, access the network or change any other files."
)


def write(path, value):
    with path.open("x") as file:
        os.fchmod(file.fileno(), 0o600)
        file.write(value)
        file.flush()
        os.fsync(file.fileno())


def profile(directory, host):
    require(directory.is_absolute() and directory.resolve() == directory)
    directory.mkdir(mode=0o700)
    control = directory / "control"
    data = dict(host.admission.profile(host.job), socket=str(control))
    write(directory / "profile", json.dumps(data))
    write(directory / "key", secrets.token_hex(32))
    return control


def fresh(store):
    require(
        hashlib.sha256(PROMPT.encode()).hexdigest()
        == "b216803c96a24a58fa3b795e9b3097aadc37d92f5b79784e3c443f0537a0393b"
    )
    verify_source({"repo": store.repo, "base": BASE, "id": "fixture"})
    require(
        store.db.execute(
            "SELECT 1 FROM sessions WHERE reserved OR account_pending OR state='pending' LIMIT 1"
        ).fetchone()
        is None
    )


def observed(observer, job, uid, stage):
    require(observer(job, uid, stage) is True)


class Assignment:
    def __init__(self, host, driver, session, operator):
        self.host, self.driver, self.session, self.operator = (
            host,
            driver,
            session,
            operator,
        )
        self.used = False

    def alive(self):
        return self.operator.observe(self.host.job, self.driver.uid, "running") is True

    def released(self, job):
        require(self.session.closed and self.driver.clean_exit)
        require(self.driver.closed and self.driver.browser_checked)
        observed(self.operator.observe, job, self.driver.uid, "removed")
        verify_source(self.host.store.get(job))

    def confirm(self, stage, job, proof):
        require(job == self.host.job and proof.uid == self.driver.uid)
        self.released(job)
        require(self.operator.private.confirm(stage, job, proof) is True)
        self.released(job)
        return True

    def run(self):
        require(not self.used and self.host.accepted.is_set())
        self.used = True
        # Replace even interruption exceptions at the private boundary. Raising
        # outside the handler keeps the original context out of service logs.
        stage = "session and source check"
        with suppress(BaseException):
            self.session.watch(lambda: bool(self.host.store.get(self.host.job)["stop"]))
            self.session.verify()
            verify_source(self.host.store.get(self.host.job))
            stage = "admission"
            observed(self.operator.observe, self.host.job, None, "admission")
            stage = "execution or release"
            connect = self.session.connector(self.driver, self.alive)
            return execute(
                self.host,
                self.driver,
                connect,
                self.confirm,
                pre_release=lambda: self.released(self.host.job),
            )
        self.host.halted.set()
        # Stop a request that failed before entering the owner lock. A
        # concurrent cancellation already holds the pre-authenticated account.
        with self.host.store.transaction():
            self.host.store.db.execute(
                "UPDATE sessions SET state='failed',prompt='' WHERE id=? AND state='pending' AND reserved=0 AND stop=0",
                (self.host.job,),
            )
        raise Refused(
            f"Stopped at {stage}. Keep the assignment held for reconciliation."
        )


@contextmanager
def stage(store, root, session, operator):
    # One persistent exercise per dedicated private ledger. Never reuse its
    # marker even if startup or profile publication was interrupted.
    fresh(store)
    session.verify()
    run = "run_" + secrets.token_hex(6)
    write(store.root / "supervised-spent", run)
    fd = os.open(store.root, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)
    approval = Admission(
        run=run,
        base=BASE,
        prompt=PROMPT,
        subscription_only=True,
        capacity_confirmed=True,
        paid_fallbacks_off=True,
        isolated=True,
        signed_in=True,
    )
    host = Host(store, approval)
    target = RestrictedRemote(
        operator.cluster, operator.owner, store, verify_reader=operator.verify_reader
    )
    target.bind(host.job, lambda: not store.get(host.job)["stop"])
    control = profile(root, host)
    with listen(host, control):
        try:
            write(root / "assignment", run + "\n" + BASE + "\n")
            yield Assignment(host, Driver(store, target), session, operator)
        finally:
            host.halted.set()


@contextmanager
def supervise(store, root: Path, operator):
    """Caller owns the service window, fences, cleanup and terminal readback."""
    # Return a fixed stage, never a live exception carrying private fields.
    stage_name = "operator preflight"
    with suppress(BaseException):
        require(operator.qualified() is True)
        require(root.is_absolute() and root.resolve() == root)
        require(not os.path.lexists(root))
        require(not os.path.lexists(store.root / "supervised-spent"))
        fresh(store)
        stage_name = "native sign-in"
        with authenticated(operator.binary, operator.private) as session:
            stage_name = "staging"
            with stage(store, root, session, operator) as assignment:
                stage_name = "operator window"
                yield assignment
                stage_name = "shutdown"
        return
    raise Refused(
        f"Stopped at {stage_name}. Independently check the account and assignment."
    )
