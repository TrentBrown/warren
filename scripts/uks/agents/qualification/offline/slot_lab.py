"""Run only with local offline/check.py. No scheduler, model or external network."""

import os
import re
import subprocess as sp
import sys
from pathlib import Path

from lab_pods import Absent, Unscheduled
from lab_requests import request
from ledger import Ledger
from pull_admission import DRIVER, OWNER, PULL_NAME, UID, Admission
from pull_recovery import Cleanup, Journal
from restricted import IMAGE, Restricted
from slot_setup import config, reserve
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
        self.observed = Unscheduled()
        self.uid = self.job = self.admission = None
        self.p = config()
        self.guard()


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

    journal = Journal(db, policy)
    Cleanup(journal, peer, Absent(JOB)).remove(JOB, None)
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

    class NoAdoption:
        def current(self):
            raise AssertionError("A submitted worker cannot be adopted")

    row = journal.read()
    require(row["phase"] == "submitted" and row["pod_uid"] is None)
    for claimed in (None, uid):
        try:
            Cleanup(journal, peer, NoAdoption()).remove(JOB, claimed)
        except Refused:
            require(journal.read() == row and db.get(JOB)["reserved"])
            peer.verify(driver.policy, driver.secret_uid)
        else:
            raise RuntimeError("recovery adopted a pending worker")
    print(
        "PASS pinned kubectl creation, owner-only secret, wrong UID denial, contested slot and restart refusal"
    )
    require(driver.state() == "pending")
    # The lab has no nodes. Harness-only cleanup of its unscheduled object.
    code, data = request(
        "DELETE",
        "pods/" + JOB,
        DRIVER,
        {"kind": "DeleteOptions", "apiVersion": "v1", "preconditions": {"uid": uid}},
    )
    require(code == 200)
    driver.observed.deleted(data, driver.expected, uid, "pending", receipt=True)
    Absent(JOB).current()
    # The lab observed the deletion directly. The reopened controller still
    # lacks a durable Pod UID, so it must refuse release even now.
    try:
        journal.release(peer, driver.secret_uid)
    except Refused:
        require(journal.read() == row)
    else:
        raise RuntimeError("submitted pull released without a removal record")
    # Only the isolated harness may retire its own verified synthetic Secret.
    peer.verify(driver.policy, driver.secret_uid)
    require(peer.delete(driver.policy, driver.secret_uid) == driver.secret_uid)
    require(
        journal.read() == row
        and peer.uid() is None
        and db.get(JOB)["reserved"]
        and not db.get(JOB)["result"]
    )
    require(b"synthetic-only" not in (root / "sessions.db").read_bytes())
    print(
        "PASS lab rollback, original UIDs absent, uncertain outcome still reserved, no delivery"
    )

    db.db.close()


def run():
    peer = Peer()
    first = recover_before_submit(peer)
    root = Path("/tmp/slot")
    driver, uid = submit(root, peer, first)
    reject_competing_job(root)
    recover_pending(root, peer, driver, uid)
