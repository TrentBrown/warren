"""UKS executor for the scripted exercise. No cluster setup or secret mutation."""

import json
import os
import re
import subprocess as sp
import time

from cluster import timeout
from exercise import read_json
from observations import Observations
from qualification_profile import (
    ENTRY,
    NS,
    isolated,
    manifest,
    profile,
    verify_config,
)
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
        require(not self.observed.conflict)
        self.observed.conflict = True
        record = read_json(raw)
        require(type(record) is dict)
        self.observed.conflict = False
        return record

    def state(self):
        raw = self.api("get", "pod", self.job, "--ignore-not-found", "-o", "json")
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

    def identity(self):
        self.guard()
        if self.admission is not None:
            # Scheduler binding belongs to a later GET, never the create reply.
            require("nodeName" not in self.admission["spec"])
            require(
                self.observed.observe(self.admission, self.expected, self.uid)
                in ("pending", "ready")
            )
            with timeout(120):
                while (status := self.state()) != "ready":
                    require(status == "pending")
                    time.sleep(1)
            self.admission = None
        require(self.state() == "ready")
        return self.uid

    def command(self, action):
        require(action in ("serve", "check", "stop"))
        self.identity()
        return self.args(
            "exec", "-i", self.job, "-c", "executor", "--", *ENTRY, action, self.uid
        )

    def confirm_deletion(self, raw, state, *, receipt=False):
        observed = self.pod_reply(raw)
        if receipt and observed.get("kind") == "Status":
            require(observed["status"] == "Success")
            require((observed.get("details") or {}).get("uid", self.uid) == self.uid)
            return
        require(
            self.observed.observe(observed, self.expected, self.uid, deleting=True)
            == state
        )

    def remove(self, uid):
        # A rejected or incomplete admission is an operator recovery case.
        require(self.uid and self.uid == uid and self.admission is None)
        require(not self.observed.conflict)
        with timeout(100):
            first = self.state()
            if first == "ready":
                sp.run(
                    self.command("stop"),
                    env=ENV,
                    timeout=15,
                    check=True,
                    stdin=sp.DEVNULL,
                    stdout=sp.DEVNULL,
                    stderr=sp.DEVNULL,
                )
            require(first in ("ready", "pending", "succeeded", "failed"))
            state = self.state()
            if first in ("succeeded", "failed"):
                require(first == state)
            while state not in ("succeeded", "failed"):
                require(state in ("ready", "pending"))
                time.sleep(1)
                state = self.state()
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
                raw = self.api(
                    "get", "pod", self.job, "--ignore-not-found", "-o", "json"
                )
                if raw == b"":
                    return state == "succeeded"
                self.confirm_deletion(raw, state)
                time.sleep(1)
