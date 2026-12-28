"""Offline acceptance tests for Warren's interactive UKS controller."""
import copy
import json
from pathlib import Path
import subprocess as sp
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ledger
import operator_session as op
import pod
import server
import wire
import workspace

LIMITS = dict(total=2, claude=2, codex=1)
CONFIG = dict(enabled=True, image="ghcr.io/project/worker@sha256:"+"a"*64,
              checks="ghcr.io/project/test@sha256:"+"b"*64, limits=LIMITS,
              proxy="10.0.0.5", context="test", kubeconfig="offline", sha256="0"*64,
              lifetime=1800, check=["/usr/bin/true"])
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
        if self.barrier:
            self.barrier.wait(5)

    def exec_args(self, action, tty):
        assert action == "open" and tty
        return [action]

    def check_args(self, args):
        return args

    def save(self):
        self.files["existing"] = (0o644, self.prompt)
        self.files["nested/new"] = (0o755, b"new")
        self.files.pop("gone")
        self.files[wire.REPORT] = (0o644, b"findings")
        return wire.encode(self.files)

    def remove(self):
        self.removed = True


def git(repo, *args):
    return sp.check_output(["git", *args], cwd=repo, stderr=sp.DEVNULL).decode().strip()


class Sessions(unittest.TestCase):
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

    def test_parallel_claude_and_delivery(self):
        barrier = threading.Barrier(2)
        errors = []
        def run(job):
            store = self.connect()
            try:
                s = self.supervisor(store, job, barrier)
                s.start()
                self.assertTrue(s.cluster.removed)
            except BaseException as error:
                errors.append(error)
                barrier.abort()
            finally:
                store.db.close()

        hook = self.repo / ".git/hooks/reference-transaction"
        hook.write_text("#!/bin/sh\ntouch hook-ran\nexit 1\n")
        hook.chmod(0o755)
        jobs = [self.job("implement"), self.job("debug")]
        threads = [threading.Thread(target=run, args=(job,)) for job in jobs]
        with patch.object(op, "confirm", return_value=True):
            for t in threads:
                t.start()
            for t in threads:
                t.join(15)
                self.assertFalse(t.is_alive())
        if errors:
            raise errors[0]
        for job, answer in zip(jobs, ("implement", "debug"), strict=True):
            result = self.store.result(job)
            ref = result["branch"]
            self.assertEqual(result["untrusted_report"], "findings")
            self.assertEqual(git(self.repo, "show", ref+":existing"), answer)
            self.assertEqual(git(self.repo, "show", ref+":link"), "existing")
            self.assertEqual(git(self.repo, "rev-parse", ref+"^"), self.base)
            self.assertEqual(git(self.repo, "diff", "--name-status", self.base, ref),
                             "M\texisting\nD\tgone\nA\tnested/new")
        self.assertEqual(git(self.repo, "status", "--porcelain"), "M existing")

    def test_unchanged_review_and_link_collision(self):
        work = workspace.Workspace(self.store.get(self.job()))
        raw = work.snapshot()
        self.assertEqual(work.publish(raw)["commit"], self.base)
        with self.assertRaises(wire.Refused):
            work.publish(wire.encode({"link": (0o644, b"no")}))
        with self.assertRaises(sp.CalledProcessError):
            work.publish(raw)

    def test_caps_and_project_boundary(self):
        first = self.job()
        third = self.job()
        self.store.reserve(first, LIMITS, "profile")
        other = self.connect("second")
        self.addCleanup(other.db.close)
        second = other.request("codex", self.base, "ask")["id"]
        fourth = other.request("codex", self.base, "ask")["id"]
        other.reserve(second, LIMITS, "profile")
        with self.assertRaises(wire.Refused):
            other.get(first)
        with self.assertRaises(wire.Refused):
            self.store.reserve(first, LIMITS, "profile")
        with self.assertRaises(wire.Refused):
            self.store.reserve(third, LIMITS, "profile")
        self.assertEqual(self.store.status(third)["state"], "pending")
        self.store.finish(first)
        with self.assertRaises(wire.Refused):
            other.reserve(fourth, LIMITS, "profile")
        self.store.reserve(third, LIMITS, "profile")

    @patch.object(op, "confirm", return_value=True)
    def test_cleanup_failure_recovery(self, _):
        job = self.job()
        s = self.supervisor(self.store, job)
        s.cluster.remove = lambda: wire.require(False)
        with self.assertRaises(wire.Refused):
            s.start()
        new = self.connect()
        self.addCleanup(new.db.close)
        self.assertEqual(new.get(job)["reserved"], 1)
        with self.assertRaises(wire.Refused):
            new.result(job)
        self.supervisor(new, job).reconcile()
        self.assertEqual(new.get(job)["reserved"], 0)
        self.assertEqual(new.status(job)["state"], "failed")

    @patch.object(op, "confirm", return_value=True)
    def test_cancel_during_cli(self, _):
        job, other = self.job(), self.job()
        self.store.reserve(other, LIMITS, "profile")
        s = self.supervisor(self.store, job)
        def stop(_):
            self.store.cancel(job)
            s.active()
        s.monitor = stop
        with patch.object(s.cluster, "logout", create=True) as logout:
            with self.assertRaises(wire.Refused):
                s.start()
            logout.assert_called_once()
        self.assertTrue(s.cluster.removed)
        self.assertEqual(self.store.status(job)["state"], "cancelled")
        self.assertEqual(self.store.get(other)["reserved"], 1)
        with self.assertRaises(wire.Refused):
            self.store.result(job)

    def test_account_check(self):
        job = self.job()
        s = self.supervisor(self.store, job)
        with patch.object(op, "confirm", side_effect=lambda message, word: word != "CLOSED"):
            with self.assertRaises(wire.Refused):
                s.start()
        self.assertTrue(s.cluster.removed)
        self.assertEqual(self.store.status(job)["state"], "account-check")
        with self.assertRaises(wire.Refused):
            self.store.result(job)

    def test_mcp_protocol(self):
        def request(action, **args):
            params = dict(name="warren_agent_"+action, arguments=args)
            message = dict(method="tools/call", params=params, jsonrpc="2.0", id=1)
            return server.handle(self.store, message)
        result = request("start", provider="codex", commit=self.base, prompt="say hi")
        job = json.loads(result["content"][0]["text"])["id"]
        self.assertIn("pending", request("status", job=job)["content"][0]["text"])
        self.assertTrue(request("result", job=job)["isError"])
        self.assertIn("cancelled", request("cancel", job=job)["content"][0]["text"])
        self.assertTrue(request("start", provider="claude", commit=self.base, prompt="do it", path="/")["isError"])
        for provider, prompt in (("api", "ask"), ("claude", "x"*32769), ("codex", "")):
            self.assertTrue(request("start", provider=provider, commit=self.base, prompt=prompt)["isError"])

    def test_pod_identity_and_placement(self):
        obj = pod.manifest(self.store.get(self.job()), CONFIG, b"secret prompt")
        self.assertNotIn("secret prompt", json.dumps(obj))
        spec = obj["spec"]
        self.assertFalse(spec["automountServiceAccountToken"])
        self.assertEqual(spec["activeDeadlineSeconds"], 1800)
        self.assertTrue(all("emptyDir" in v for v in spec["volumes"]))
        self.assertFalse(any(v["name"] == "login" for v in spec["containers"][1]["volumeMounts"]))
        actual = copy.deepcopy(obj)
        actual["metadata"]["uid"] = UID
        actual["status"] = dict(phase="Running", containerStatuses=[
            dict(ready=True, restartCount=0, state={"running": {}})]*2)
        self.assertTrue(pod.observed(actual, obj, UID))
        with self.assertRaises(wire.Refused):
            pod.observed(actual, obj, "new")
        for key, val in (("automountServiceAccountToken", True), ("hostNetwork", True),
                         ("activeDeadlineSeconds", 12345), ("volumes", [])):
            with self.assertRaises(wire.Refused):
                pod.observed(dict(actual, spec=dict(spec, **{key: val})), obj, UID)

    def test_wrong_uid_cleanup_refused(self):
        cluster = op.Cluster(CONFIG, self.job())
        cluster.uid = UID
        cluster.get = lambda: {"metadata": {"uid": "replaced"}}
        with self.assertRaises(wire.Refused):
            cluster.remove()

    def test_wire_rejects_unsafe_files(self):
        for path in ("/hidden", "../sibling", ".git/config", ".codex/config.toml", ".env"):
            with self.assertRaises(wire.Refused):
                wire.encode({path: (0o644, b"")})
        with self.assertRaises(wire.Refused):
            wire.collect(self.repo)
        data = wire.encode({"ok": (0o644, b"text")})
        for raw in (data + data, data[:-1]):
            with self.assertRaises(wire.Refused):
                wire.decode(raw)


if __name__ == "__main__":
    unittest.main()
