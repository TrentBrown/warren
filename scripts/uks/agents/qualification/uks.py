"""UKS executor for the scripted exercise. No cluster setup or secret mutation."""

import json
import os
import re
import subprocess as sp
import time

from cluster import timeout
from exercise import read_json
from observations import Observations
from pod_receipt import confirm_absent
from qualification_profile import ENTRY, NS, isolated, manifest, profile, verify_config
from wire import require

ENV = {"PATH": os.environ["PATH"], "LANG": "C.UTF-8", "HOME": "/nonexistent"}


class UKS:
    pod_manifest = staticmethod(manifest)

    def __init__(self, path):
        self.p = profile(path)
        self.uid = None
        self.job = self.admission = None
        self.observed = Observations()
        self.guard()

    def args(self, *args):
        verify_config(self.p)
        return [
            "kubectl",
            "--kubeconfig",
            self.p["kubeconfig"],
            "--context",
            self.p["context"],
            "--namespace",
            NS,
            *args,
        ]

    def api(self, *args, body=None):
        return sp.run(
            self.args("--request-timeout=10s", *args),
            env=ENV,
            input=json.dumps(body).encode() if body else b"",
            timeout=15,
            check=True,
            stdout=sp.PIPE,
            stderr=sp.DEVNULL,
        ).stdout

    def guard(self):
        policies = read_json(
            self.api("get", "networkpolicies.networking.k8s.io", "-o", "json")
        )
        require(not policies.get("metadata", {}).get("continue"))
        isolated(policies["items"])

    def pod_reply(self, raw):
        # Decode failures are as ambiguous as a conflicting parsed identity.
        # A later clean GET cannot re-enable stop, deletion or slot release.
        with self.observed.validating():
            record = read_json(raw)
            require(type(record) is dict)
            return record

    def _pod_bytes(self):
        return self.api("get", "pod", self.job, "--ignore-not-found", "-o", "json")

    def state(self):
        raw = self._pod_bytes()
        if raw == b"":
            self.observed.conflict = True
            return "absent"
        require(self.uid)
        return self.observed.observe(self.pod_reply(raw), self.expected, self.uid)

    def create(self, job, *, before_send=None):
        require(self.job is None)
        self.expected = self.pod_manifest(job, self.p["image"])
        self.guard()
        if before_send is not None:
            before_send()
        self.job = job
        pod = self.pod_reply(
            self.api("create", "-f", "-", "-o", "json", body=self.expected)
        )
        uid = pod["metadata"]["uid"]
        require(re.fullmatch("[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}", uid))
        # Return before any admission or readiness check so Controller.start
        # durably records the creation UID, even for a rejected Pod.
        self.uid = uid
        self.admission = pod
        return uid

    def _guarded_state(self):
        self.guard()
        if self.admission is None:
            return self.state()
        initial = self.observed.created(self.admission, self.expected, self.uid)
        require(initial in ("pending", "ready"))
        with timeout(120):
            while True:
                status = self.state()
                if status == "ready":
                    # The first ready read permits verified teardown. Starting
                    # the turn requires two consecutive reads within this wait.
                    self.admission = None
                    status = self.state()
                    if status == "ready":
                        return status
                require(status in ("pending", "exiting"))
                time.sleep(1)

    def identity(self):
        require(self._guarded_state() == "ready")
        return self.uid

    def command(self, action):
        require(action in ("serve", "check", "stop"))
        return self._command_args(action, self.identity())

    def _command_args(self, action, uid):
        return self.args(
            "exec", "-i", self.job, "-c", "executor", "--", *ENTRY, action, uid
        )

    def confirm_deletion(self, raw, state, *, receipt=False):
        observed = self.pod_reply(raw)
        self.observed.deleted(observed, self.expected, self.uid, state, receipt=receipt)

    def _shutdown_state(self, *, sent):
        # Both observations use the same wait/exit rules. Only a ready
        # recheck under the profile's guards can authorize the first stop.
        state = self.state()
        if state == "ready" and not sent:
            return self._guarded_state()
        return state

    def _stop_and_wait(self):
        state = self._shutdown_state(sent=False)
        if state in ("succeeded", "failed"):
            # Reconfirm an already terminal worker before requesting deletion.
            require(self.state() == state)
            return state
        sent = False
        while state not in ("succeeded", "failed"):
            require(state in ("ready", "pending", "exiting"))
            if state == "ready" and not sent:
                sp.run(
                    self._command_args("stop", self.uid),
                    env=ENV,
                    timeout=15,
                    check=True,
                    stdin=sp.DEVNULL,
                    stdout=sp.DEVNULL,
                    stderr=sp.DEVNULL,
                )
                sent = True
            else:
                time.sleep(1)
            state = self._shutdown_state(sent=sent)
        return state

    def confirm_absent(self):
        confirm_absent(self.p, self.job)

    def remove(self, uid):
        require(self.uid and self.uid == uid and not self.observed.conflict)
        # Before readiness, only a bound exit can be reconfirmed for deletion.
        admitted = self.admission is None
        require(admitted or self.observed.verified_exit)
        with timeout(100):
            state = self._stop_and_wait()
            options = {
                "kind": "DeleteOptions",
                "apiVersion": "v1",
                "preconditions": {"uid": uid},
            }
            receipt = self.api(
                "delete",
                "--raw",
                f"/api/v1/namespaces/{NS}/pods/{self.job}",
                "-f",
                "-",
                body=options,
            )
            self.confirm_deletion(receipt, state, receipt=True)
            # A terminating or replaced record is not proof of absence.
            while True:
                raw = self._pod_bytes()
                if raw == b"":
                    with self.observed.validating():
                        self.confirm_absent()
                    return admitted and state == "succeeded"
                self.confirm_deletion(raw, state)
                time.sleep(1)
