"""Offline operator fixture, simulated cluster and disposable Git project."""

import subprocess as sp
import tempfile
import unittest
from pathlib import Path

import ledger
import operator_session as op
import wire

LIMITS = {"total": 2, "claude": 2, "codex": 1}
CONFIG = {
    "enabled": True,
    "image": "ghcr.io/project/worker@sha256:" + "a" * 64,
    "checks": "ghcr.io/project/test@sha256:" + "b" * 64,
    "limits": LIMITS,
    "proxy": "10.0.0.5",
    "context": "test",
    "kubeconfig": "offline",
    "sha256": "0" * 64,
    "lifetime": 1800,
    "check": ["/usr/bin/true"],
}
UID = "00000000-0000-0000-0000-000000000001"


class FakeCluster:
    def __init__(self, barrier=None):
        self.barrier = barrier
        self.uid = None
        self.removed = False

    def create(self, spec):
        self.uid = UID
        self.spec = spec
        return self.uid

    def ready(self):
        return True

    def load(self, packet):
        self.prompt, files = packet.split(b"\0", 1)
        self.files = wire.decode(files)

    def exec_args(self, action, tty):
        assert action == "open" and tty
        if self.barrier:
            self.barrier.wait(5)
        return [action]

    def check_args(self, args):
        return args

    def save(self):
        self.files["existing"] = (0o644, self.prompt)
        self.files["nested/new"] = (0o755, b"new")
        self.files.pop("gone")
        self.files[wire.REPORT] = (0o644, b"findings")
        return wire.encode(self.files)

    def logout_if_present(self):
        self.logout_attempted = True

    def remove(self):
        self.removed = True


def git(repo, *args):
    return sp.check_output(["git", *args], cwd=repo, stderr=sp.DEVNULL).decode().strip()


class SessionFixture(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name) / "state"
        self.repo = Path(tmp.name) / "project"
        self.repo.mkdir()
        git(self.repo, "init", "-q")
        for key, value in (("user.name", "Tester"), ("user.email", "test@example.invalid")):
            git(self.repo, "config", key, value)
        (self.repo / "existing").write_bytes(b"base")
        (self.repo / "gone").write_bytes(b"delete")
        (self.repo / "link").symlink_to("existing")
        git(self.repo, "add", ".")
        git(self.repo, "commit", "-qm", "base")
        self.base = git(self.repo, "rev-parse", "HEAD")
        (self.repo / "existing").write_bytes(b"unsaved")
        self.store = self.connect()
        self.addCleanup(self.store.db.close)

    def connect(self, project="first"):
        return ledger.Ledger(self.root, project, self.repo)

    def job(self, prompt="implement it"):
        return self.store.request("claude", self.base, prompt)["id"]

    def supervisor(self, store, job, barrier=None):
        s = op.Supervisor(store, job, CONFIG)
        s.cluster = FakeCluster(barrier)
        s.monitor = lambda args: 0
        return s
