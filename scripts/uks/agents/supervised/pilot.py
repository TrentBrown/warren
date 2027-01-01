"""Trusted operator only. The client cannot supply inputs or callbacks."""

import hashlib
import json
import os
import secrets
from contextlib import contextmanager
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
        try:
            self.session.verify()
            verify_source(self.host.store.get(self.host.job))
            observed(self.operator.observe, self.host.job, None, "admission")
            connect = self.session.connector(self.driver, self.alive)
            return execute(
                self.host,
                self.driver,
                connect,
                self.confirm,
                pre_release=lambda: self.released(self.host.job),
            )
        except BaseException:
            self.host.halted.set()
        raise Refused("Stopped. Keep the assignment held for reconciliation.")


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
    try:
        require(operator.qualified() is True)
        require(root.is_absolute() and root.resolve() == root)
        require(not os.path.lexists(root))
        require(not os.path.lexists(store.root / "supervised-spent"))
        fresh(store)
        with authenticated(operator.binary, operator.private) as session:
            with stage(store, root, session, operator) as assignment:
                yield assignment
        return
    except BaseException:
        # Native replies and terminal details never belong in supervisor logs.
        pass
    raise Refused("Stopped. Independently check the account and assignment.")
