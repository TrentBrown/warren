"""Run only with local offline/check.py. No scheduler, model or external network."""

import os
import re
import subprocess as sp
import sys
from pathlib import Path

from codex_controller import PROFILE
from lab_requests import request
from ledger import Ledger
from observations import Observations
from pull_admission import DRIVER, OWNER, PULL_NAME, UID, Admission
from pull_recovery import Cleanup, Journal
from restricted import IMAGE, Restricted
from slot_setup import config, setup
from test_uks_profile import JOB
from wire import Refused, require


class Peer:
    def invoke(self, action, policy, uid="-"):
        require(policy == Admission(JOB, IMAGE))
        raw = (
            sp.check_output(
                [
                    sys.executable,
                    "-IB",
                    "/agents/qualification/offline/owner_lab.py",
                    action,
                    uid,
                ],
                timeout=10,
                stderr=sp.DEVNULL,
            )
            .decode()
            .strip()
        )
        require(re.fullmatch(UID, raw) or raw == "absent" and action == "uid")
        return None if raw == "absent" else raw

    def create(self, policy):
        return self.invoke("create", policy)

    def uid(self):
        return self.invoke("uid", Admission(JOB, IMAGE))

    def verify(self, policy, uid):
        require(self.invoke("verify", policy, uid) == uid)

    def delete(self, policy, uid):
        return self.invoke("delete", policy, uid)


class LocalOnly(Restricted):
    def __init__(self, peer, store):
        require(Path.cwd() == Path("/tmp") and os.environ["KUBECONFIG"] == "/tmp/own")
        self.bind_pull(peer, lambda: True, store)
        self.observed = Observations()
        self.uid = self.job = self.admission = None
        self.p = config()
        self.guard()


def reserve(db, job):
    db.db.execute(
        "INSERT INTO sessions(id,project,repo,provider,state) VALUES(?,?,?,'codex','pending')",
        (job, db.project, db.repo),
    )
    db.reserve(job, {"codex": 2, "total": 2}, PROFILE)


def recover_before_submit(peer):
    # Interrupt after the Secret was confirmed but before submitting a Pod.
    prior = Path("/tmp/pre-submit")
    db = Ledger(prior, "qualification", Path.cwd())
    reserve(db, JOB)
    policy = Admission(JOB, IMAGE)
    journal = Journal(db, policy)
    journal.begin()
    first = peer.create(policy)
    journal.move("staging", "ready", secret=first)
    db.db.close()
    db = Ledger(prior, "qualification", Path.cwd())

    class Absent:
        def current(self):
            code, reply = request("GET", "pods/" + JOB, DRIVER)
            require(
                code == 404
                and reply["reason"] == "NotFound"
                and reply["details"]["name"] == JOB
            )

    journal = Journal(db, policy)
    Cleanup(journal, peer, Absent()).remove(JOB, None)
    require(journal.read()["phase"] == "closed" and peer.uid() is None)
    db.db.close()
    print(
        "PASS reopened pre-submit journal, verified Pod absence, retired original Secret"
    )
    return first


def submit(root, peer, first):
    db = Ledger(root, "qualification", Path.cwd())
    reserve(db, JOB)
    driver = LocalOnly(peer, db)
    uid = driver.create(JOB, before_send=lambda: None)
    require(
        driver.observed.created(driver.admission, driver.expected, uid) == "pending"
    )
    require(driver.state() == "pending")
    require(driver.journal.read()["phase"] == "submitted")
    require(peer.uid() == driver.secret_uid)
    require(request("GET", "secrets/" + PULL_NAME, DRIVER)[0] == 403)
    require(
        request(
            "DELETE",
            "secrets/" + PULL_NAME,
            OWNER,
            {
                "kind": "DeleteOptions",
                "apiVersion": "v1",
                "preconditions": {"uid": first},
            },
        )[0]
        in (403, 409, 422)
    )
    require(first != driver.secret_uid)
    peer.verify(driver.policy, driver.secret_uid)
    db.db.close()
    return driver, uid


def reject_competing_job(root):
    other = Ledger(root, "other", Path.cwd())
    rival = "agent-" + "f" * 32
    reserve(other, rival)
    try:
        Journal(other, Admission(rival, IMAGE)).begin()
    except Refused:
        pass
    else:
        raise RuntimeError("new assignment displaced an uncertain pull")
    other.db.close()


def recover_pending(root, peer, driver, uid):
    db = Ledger(root, "qualification", Path.cwd())
    journal = Journal(db, driver.policy)

    class Pods:
        def current(self):
            code, data = request("GET", "pods/" + JOB, DRIVER)
            require(code in (200, 404))
            return data if code == 200 else None

    try:
        Cleanup(journal, peer, Pods()).remove(JOB, uid)
    except Refused:
        pass
    else:
        raise RuntimeError("recovery adopted a pending worker")
    print(
        "PASS pinned kubectl creation, owner-only secret, wrong UID denial, contested slot and restart refusal"
    )
    # The lab has no nodes. Harness-only cleanup of its unscheduled object.
    code, data = request(
        "DELETE",
        "pods/" + JOB,
        DRIVER,
        {"kind": "DeleteOptions", "apiVersion": "v1", "preconditions": {"uid": uid}},
    )
    require(code == 200)
    driver.observed.deleted(data, driver.expected, uid, "pending", receipt=True)
    require(Pods().current() is None)
    journal.release(peer, driver.secret_uid)
    require(
        journal.read()["phase"] == "disputed"
        and peer.uid() is None
        and db.get(JOB)["reserved"]
        and not db.get(JOB)["result"]
    )
    require(b"synthetic-only" not in (root / "sessions.db").read_bytes())
    print(
        "PASS lab rollback, original UIDs absent, uncertain outcome still reserved, no delivery"
    )

    db.db.close()


def run(k):
    setup(k)
    peer = Peer()
    first = recover_before_submit(peer)
    root = Path("/tmp/slot")
    driver, uid = submit(root, peer, first)
    reject_competing_job(root)
    recover_pending(root, peer, driver, uid)
