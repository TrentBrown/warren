"""Operator-only Kubernetes transport. No shell interpolation or transcript capture."""

import json
import os
import re
import signal
import subprocess as sp
import time
from contextlib import contextmanager

from pod import NS, WORKER, observed
from wire import MAX_WIRE, Refused, require, unframe


def expired(*_):
    raise TimeoutError()


@contextmanager
def timeout(seconds):
    previous = signal.signal(signal.SIGALRM, expired)
    signal.alarm(seconds)
    try:
        yield
    finally:
        signal.alarm(0)
        signal.signal(signal.SIGALRM, previous)


class Cluster:
    def __init__(self, p, job):
        self.command = [
            "kubectl",
            "--kubeconfig",
            p["kubeconfig"],
            "--context",
            p["context"],
            "--namespace",
            NS,
        ]
        self.job = job
        self.env = {"PATH": os.environ["PATH"], "HOME": os.environ["HOME"], "LANG": "C.UTF-8"}
        self.uid = None
        self.expected = None

    def request(self, *args, body=None):
        return sp.run(
            [*self.command, "--request-timeout=20s", *args],
            env=self.env,
            input=json.dumps(body).encode() if body else b"",
            stdout=sp.PIPE,
            stderr=sp.DEVNULL,
            timeout=30,
            check=True,
        ).stdout

    def get(self):
        data = self.request("get", "pod", self.job, "--ignore-not-found", "-o", "json")
        return json.loads(data) if data.strip() else None

    def create(self, pod):
        self.expected = pod
        obj = json.loads(self.request("create", "-f", "-", "-o", "json", body=pod))
        uid = obj["metadata"]["uid"]
        require(re.fullmatch("[0-9a-f-]{36}", uid))
        self.uid = uid
        return uid

    def ready(self):
        return observed(self.get(), self.expected, self.uid)

    def exec_args(self, action, tty=False):
        if action == "logout":
            require(observed(self.get(), self.expected, self.uid, logout=True))
        else:
            require(self.ready())
        return [
            *self.command,
            "exec",
            "-it" if tty else "-i",
            self.job,
            "-c",
            "agent",
            "--",
            *WORKER,
            action,
            self.uid,
        ]

    def load(self, packet):
        args = self.exec_args("load")
        with (
            timeout(120),
            sp.Popen(args, stdin=sp.PIPE, stdout=sp.PIPE, stderr=sp.DEVNULL, env=self.env) as child,
        ):
            try:
                require(child.stdout.readline(80) == f"READY {self.uid}\n".encode())
                child.stdin.write(packet)
                child.stdin.close()
                require(child.wait() == 0)
            finally:
                if child.poll() is None:
                    child.kill()

    def save(self):
        args = self.exec_args("save")
        with (
            timeout(120),
            sp.Popen(
                args, stdin=sp.DEVNULL, stdout=sp.PIPE, stderr=sp.DEVNULL, env=self.env
            ) as child,
        ):
            try:
                data = child.stdout.read(MAX_WIRE + 1)
                require(len(data) <= MAX_WIRE and child.wait() == 0)
                return unframe(data)
            finally:
                if child.poll() is None:
                    child.kill()

    def logout_if_present(self):
        if self.get() is None:
            return
        try:
            self.logout()
        except (sp.SubprocessError, OSError, ValueError, KeyError, Refused):
            print("Native logout unconfirmed. Check provider sessions before confirming closure.")

    def logout(self):
        sp.run(
            self.exec_args("logout"),
            check=True,
            timeout=35,
            stdin=sp.DEVNULL,
            stdout=sp.DEVNULL,
            stderr=sp.DEVNULL,
            env=self.env,
        )

    def check_args(self, check):
        require(self.ready())
        # A separate mount namespace and a disposable writable copy for tests.
        script = (
            'test "$POD_UID" = "$1" && shift && mkdir /tmp/build && '
            'cp -R /workspace/. /tmp/build/ && cd /tmp/build && exec "$@"'
        )
        return [
            *self.command,
            "exec",
            self.job,
            "-c",
            "checks",
            "--",
            "/bin/sh",
            "-ec",
            script,
            "check",
            self.uid,
            *check,
        ]

    def remove(self):
        pod = self.get()
        if pod is None:
            return
        require(self.uid and pod["metadata"]["uid"] == self.uid, "Wrong Pod. Reconcile manually.")
        options = {"apiVersion": "v1", "kind": "DeleteOptions", "preconditions": {"uid": self.uid}}
        self.request(
            "delete", "--raw", f"/api/v1/namespaces/{NS}/pods/{self.job}", "-f", "-", body=options
        )
        for _ in range(60):
            if self.get() is None:
                return
            time.sleep(1)
        raise TimeoutError("Pod removal unverified")
