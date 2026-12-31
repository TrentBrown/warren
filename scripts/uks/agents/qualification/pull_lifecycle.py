"""Shared pull lifecycle. Only the owner handles Secret data."""

import re

from pull_admission import UID, Admission, pod_request, pull_manifest
from pull_recovery import Journal
from uks import UKS
from wire import require


class PullLifecycle(UKS):
    pod_manifest = staticmethod(pull_manifest)

    def bind_pull(self, owner, active, store):
        self.store = store
        self.owner, self.active = owner, active
        self.policy = self.secret_uid = None
        self.started = self.closing = self.conflict = False

    def submitting(self, body):
        require(not self.closing)
        request = pod_request(self.job, "CREATE") | {"object": body}
        self.check_owner()
        self.policy.check(request, secret_uid=self.secret_uid)
        require(self.active())
        self.journal.move("ready", "submitted")
        try:
            require(self.active())
        except BaseException:
            # The API call cannot have started. If this write fails or
            # we crash, recovery still sees an uncertain submission.
            self.journal.move("submitted", "ready")
            raise

    def check_owner(self):
        require(not self.conflict and self.secret_uid)
        self.conflict = True
        self.owner.verify(self.policy, self.secret_uid)
        self.conflict = False

    def release(self):
        # No retry or adoption after an ambiguous receipt. The ledger holds
        # capacity unless both removal paths independently prove absence.
        require(not self.conflict)
        self.journal.release(self.owner, self.secret_uid)

    def create(self, job, *, before_send=None):
        require(not self.started and callable(before_send))
        self.policy = Admission(job, self.p["image"])
        self.started = True

        def stage():
            # Mark the attempt before the first potential external side effect.
            before_send()
            self.journal = Journal(self.store, self.policy)
            self.journal.begin()
            uid = self.owner.create(self.policy)
            require(isinstance(uid, str) and re.fullmatch(UID, uid))
            self.journal.move("staging", "ready", secret=uid)
            self.secret_uid = uid
            self.guard()
            self.check_owner()
            require(self.active())

        try:
            return super().create(job, before_send=stage)
        except BaseException:
            if self.secret_uid:
                self.closing = True
                # A lost create reply is indistinguishable from a running Pod.
                if self.journal.read()["phase"] == "ready":
                    self.release()
            raise

    def _guarded_state(self):
        require(not self.closing)
        self.check_owner()
        state = super()._guarded_state()
        self.check_owner()
        return state

    def remove(self, uid):
        require(not self.closing and uid and uid == self.uid)
        try:
            row = self.journal.read()
            require(row["phase"] == "submitted" and row["pod_uid"] in (None, uid))
            require(row["secret_uid"] == self.secret_uid)
            clean = super().remove(uid)
            self.journal.move("submitted", "removed", pod=uid)
            self.release()
            return clean
        finally:
            self.closing = True
