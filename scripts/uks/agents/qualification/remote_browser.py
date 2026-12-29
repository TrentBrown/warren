"""Two single-use UKS Pods per synthetic assignment. No local browser fallback."""

import json
import os
import subprocess as sp

from codex_controller import NeverCreated
from exercise import AFTER
from uks import ENTRY, ENV, UKS
from wire import require


class RemoteBrowser(UKS):
    def probe(self, body, unsettled):
        require(body == AFTER and self.uid and self.admission is None)
        require(self.identity() == self.uid)
        challenge = os.urandom(32)
        unsettled.set()
        result = sp.run(
            self.args(
                "exec",
                "-i",
                self.job,
                "-c",
                "executor",
                "--",
                *ENTRY,
                "observe",
                self.uid,
            ),
            env=ENV,
            input=challenge + body,
            stdout=sp.PIPE,
            stderr=sp.DEVNULL,
            timeout=35,
            check=True,
        )
        require(result.stdout == challenge + self.uid.encode() + b"\nPASS\n")
        require(self.identity() == self.uid)
        unsettled.clear()


class Pair:
    def __init__(self, worker_profile, browser_profile, state):
        self.worker = UKS(worker_profile)
        self.browser = RemoteBrowser(browser_profile)
        self.p = self.worker.p
        other = self.browser.p
        require(all(self.p[k] == other[k] for k in ("context", "sha256")))
        require(self.p["image"].split("@")[1] != other["image"].split("@")[1])
        self.state = state
        self.assignment = self.active = None
        self.submitted = False
        self.attempted = False
        self.ready = False

    @property
    def uid(self):
        return self.worker.uid

    def bind(self, job, active):
        # Bound only to the new assignment in qualify(), never on recovery.
        require(self.assignment is None and job and callable(active))
        self.assignment, self.active = job, active

    def fence(self, job):
        require(job == self.assignment and self.active is not None)
        require(not self.submitted and not self.attempted)
        require(self.worker.job is None and self.worker.uid is None)
        require(self.browser.job is None and self.browser.uid is None)
        self.active = None
        return NeverCreated(job)

    def create(self, job):
        def authorize():
            require(self.active and self.active() and not self.submitted)
            # From this point even a lost reply needs operator reconciliation.
            self.submitted = True

        require(job == self.assignment and not self.submitted)
        require(self.active and self.active())
        return self.worker.create(job, before_send=authorize)

    def receipt(self):
        return {
            "job": self.browser.job,
            "uid": self.browser.uid,
            "image": self.browser.p["image"],
            "operator_checks": self.browser.p["verified"],
        }

    def identity(self):
        require(self.submitted and self.active)
        active = self.active
        uid = self.worker.identity()
        require(active())
        if not self.attempted:
            # Controller.start has durably bound the worker to its reservation.
            # Record the companion before waiting for admission or executing.
            def mark_attempt():
                # Check after network policy lookup, just before submitting.
                require(active())
                self.attempted = True

            name = "agent-" + os.urandom(16).hex()
            require(name != self.worker.job)
            self.record("intent", {"job": name})
            other = self.browser.create(name, before_send=mark_attempt)
            require(self.attempted)
            require(other and other != uid)
            self.record("created", self.receipt())
            require(self.browser.identity() == other)
            require(self.worker.identity() == uid)
            self.ready = True
        require(self.ready and self.browser.identity() == self.browser.uid)
        return uid

    def record(self, stage, details):
        path = self.state / f"{self.worker.job}.browser-{stage}.json"
        with path.open("x") as f:
            json.dump(details, f)
            f.flush()
            os.fsync(f.fileno())
        fd = os.open(self.state, os.O_DIRECTORY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)

    def command(self, action):
        require(self.ready and action in ("serve", "check"))
        return self.worker.command(action)

    def remove(self, uid):
        require(uid and uid == self.uid)
        # Attempt both cleanups even when one cannot be confirmed. A thrown
        # error leaves the ledger reserved for operator reconciliation.
        try:
            clean = self.worker.remove(uid)
        finally:
            if self.attempted:
                require(self.browser.uid and self.browser.uid != uid)
                observed = self.browser.remove(self.browser.uid)
            else:
                observed = True
        return clean is True and observed is True
