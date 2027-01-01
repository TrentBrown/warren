"""Durable ownership and cleanup boundaries for both pull transports."""

import re

from codex_controller import PROFILE, NeverCreated, Removal, own
from pull_admission import UID, Admission
from wire import Refused, require


class Journal:
    """Single writer under the controller's assignment lock. Never store Secret data."""

    def __init__(self, store, policy):
        self.store, self.policy = store, policy

    def begin(self):
        with self.store.transaction():
            row = self.store.get(self.policy.job)
            require(
                row["reserved"]
                and row["state"] == "starting"
                and row["profile"] == PROFILE
            )
            self.store.db.execute("""CREATE TABLE IF NOT EXISTS fixture_pulls(
                job TEXT PRIMARY KEY, image TEXT NOT NULL, phase TEXT NOT NULL,
                secret_uid TEXT, pod_uid TEXT)""")
            # One shared controller ledger backs the entire dedicated namespace.
            # Acquire within the same BEGIN IMMEDIATE as the durable intent.
            require(
                self.store.db.execute(
                    "SELECT 1 FROM fixture_pulls WHERE phase <> 'closed' LIMIT 1"
                ).fetchone()
                is None,
                "Pull slot reserved",
            )
            self.store.db.execute(
                "INSERT INTO fixture_pulls(job,image,phase) VALUES(?,?,'staging')",
                (self.policy.job, self.policy.image),
            )

    def move(self, previous, phase, *, secret=None, pod=None):
        with self.store.transaction():
            change = self.store.db.execute(
                """UPDATE fixture_pulls
                SET phase=?,secret_uid=coalesce(secret_uid,?),pod_uid=coalesce(pod_uid,?)
                WHERE job=? AND image=? AND phase=?""",
                (phase, secret, pod, self.policy.job, self.policy.image, previous),
            )
            require(change.rowcount == 1)

    def read(self):
        entry = self.store.db.execute(
            "SELECT * FROM fixture_pulls WHERE job=? AND image=?",
            (self.policy.job, self.policy.image),
        ).fetchone()
        require(entry)
        return entry

    def release(self, owner, uid):
        row = self.read()
        require(row["secret_uid"] == uid and uid and re.fullmatch(UID, uid))
        # Preserve the original identities until the Pod is proven absent.
        stage = row["phase"]
        require(
            (stage == "ready" and row["pod_uid"] is None)
            or (stage == "removed" and re.fullmatch(UID, row["pod_uid"] or ""))
        )
        self.move(stage, "deleting")
        try:
            owner.verify(self.policy, uid)
            receipt = owner.delete(self.policy, uid)
            require(receipt == uid and owner.uid() is None)
        except OSError:
            raise Refused("Pull cleanup unconfirmed") from None
        self.move("deleting", "closed")


class Cleanup:
    """Only implement remove for Controller.reconcile. Never attach, exec or publish."""

    def __init__(self, journal, owner, pods):
        self.journal, self.owner, self.pods = journal, owner, pods

    def remove(self, job, uid):
        row = self.journal.read()
        require(job == row["job"] and row["pod_uid"] == uid)
        require(row["phase"] in ("ready", "removed", "closed"))
        require(
            (row["phase"] != "ready" or uid is None)
            and (row["phase"] != "removed" or uid)
        )
        require(self.pods.current() is None)
        if row["phase"] != "closed":
            self.journal.release(self.owner, row["secret_uid"])
        require(self.owner.uid() is None and self.pods.current() is None)
        if uid is None:
            return NeverCreated(job)
        require(re.fullmatch(UID, uid))
        return Removal(uid, True, True)


def recover(store, job, image, owner, pods):
    cleanup = Cleanup(Journal(store, Admission(job, image)), owner, pods)
    with own(store, job, cleanup) as controller:
        row = store.get(job)
        require(row["profile"] == PROFILE and row["reserved"])
        require(row["state"] in ("starting", "cleanup-required"))
        require(controller.binding()["generation"] == row["uid"])
        controller.reconcile()
