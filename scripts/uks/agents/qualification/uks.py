"""UKS executor for the scripted exercise. No cluster setup or secret mutation."""

import json
import os
import re
import subprocess as sp
import time

from cluster import timeout
from qualification_profile import (
    ENTRY,
    NS,
    isolated,
    manifest,
    profile,
    validate,
    verify_config,
)
from wire import require

ENV = {"PATH": os.environ["PATH"], "LANG": "C.UTF-8", "HOME": "/nonexistent"}


class UKS:
    def __init__(self, path):
        self.p = profile(path)
        self.uid = None
        self.job = self.admission = None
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
        policies = json.loads(
            self.api("get", "networkpolicies.networking.k8s.io", "-o", "json")
        )
        require(not policies.get("metadata", {}).get("continue"))
        isolated(policies["items"])

    def state(self):
        raw = self.api("get", "pod", self.job, "--ignore-not-found", "-o", "json")
        if not raw.strip():
            return "absent"
        require(self.uid)
        return validate(json.loads(raw), self.expected, self.uid)

    def create(self, job):
        require(self.job is None)
        self.expected = manifest(job, self.p["image"])
        self.guard()
        self.job = job
        pod = json.loads(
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
            validate(self.admission, self.expected, self.uid)
            with timeout(120):
                while (status := self.state()) != "ready":
                    require(status == "pending")
                    time.sleep(1)
            self.admission = None
        require(self.state() == "ready")
        return self.uid

    def command(self, action):
        require(action in ("serve", "check", "stop"))
        if action != "stop":
            self.identity()
        else:
            require(self.state() == "ready")
        return self.args(
            "exec", "-i", self.job, "-c", "executor", "--", *ENTRY, action, self.uid
        )

    def remove(self, uid):
        require(self.uid and self.uid == uid)
        with timeout(100):
            if self.state() == "ready":
                sp.run(
                    self.command("stop"),
                    env=ENV,
                    timeout=15,
                    check=True,
                    stdin=sp.DEVNULL,
                    stdout=sp.DEVNULL,
                    stderr=sp.DEVNULL,
                )
            while (state := self.state()) not in ("succeeded", "failed"):
                require(state in ("ready", "pending"))
                time.sleep(1)
            options = {
                "kind": "DeleteOptions",
                "apiVersion": "v1",
                "preconditions": {"uid": uid},
            }
            self.api(
                "delete",
                "--raw",
                f"/api/v1/namespaces/{NS}/pods/{self.job}",
                "-f",
                "-",
                body=options,
            )
            # A terminating or replaced record is not proof of absence.
            while True:
                raw = self.api(
                    "get", "pod", self.job, "--ignore-not-found", "-o", "json"
                )
                if not raw.strip():
                    return state == "succeeded"
                require(json.loads(raw)["metadata"]["uid"] == uid)
                time.sleep(1)
