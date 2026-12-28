"""Offline acceptance tests for Warren's interactive UKS controller."""

import copy
import json
import subprocess as sp
import sys
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import operator_session as op
import pod
import wire
from session_fixtures import CONFIG, LIMITS, UID, SessionFixture, git

import server
import workspace


class Sessions(SessionFixture):
    def test_parallel_claude_and_delivery(self):
        barrier = threading.Barrier(2)

        def run(job):
            store = self.connect()
            try:
                s = self.supervisor(store, job, barrier)
                s.start()
                self.assertTrue(s.cluster.removed)
            finally:
                store.db.close()

        hook = self.repo / ".git/hooks/reference-transaction"
        hook.write_text("#!/bin/sh\ntouch hook-ran\nexit 1\n")
        hook.chmod(0o755)
        jobs = [self.job("implement"), self.job("debug")]
        with (
            patch.object(op, "confirm", return_value=True),
            ThreadPoolExecutor(max_workers=2) as pool,
        ):
            futures = [pool.submit(run, job) for job in jobs]
            for future in futures:
                future.result(timeout=15)
        for job, answer in zip(jobs, ("implement", "debug"), strict=True):
            result = self.store.result(job)
            ref = result["branch"]
            self.assertEqual(result["untrusted_report"], "findings")
            self.assertEqual(git(self.repo, "show", ref + ":existing"), answer)
            self.assertEqual(git(self.repo, "show", ref + ":link"), "existing")
            self.assertEqual(git(self.repo, "rev-parse", ref + "^"), self.base)
            self.assertEqual(
                git(self.repo, "diff", "--name-status", self.base, ref),
                "M\texisting\nD\tgone\nA\tnested/new",
            )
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

    def test_cancel_waiting_for_checks(self):
        job = self.job()
        s = self.supervisor(self.store, job)

        def cancel(*_):
            self.store.cancel(job)
            return ([], [], [])

        with (
            patch.object(op.select, "select", side_effect=cancel),
            patch("builtins.input", side_effect=["APPROVE", "CLOSED"]),
            self.assertRaises(wire.Refused),
        ):
            s.start()
        self.assertTrue(s.cluster.removed)
        self.assertEqual(self.store.status(job)["state"], "cancelled")

    @patch.object(op, "confirm", return_value=True)
    def test_unready_pod_never_receives_workspace(self, _):
        job = self.job()
        s = self.supervisor(self.store, job)
        s.cluster.ready = lambda: False
        with patch.object(op.time, "sleep"), self.assertRaises(TimeoutError):
            s.start()
        self.assertTrue(s.cluster.removed)
        self.assertFalse(hasattr(s.cluster, "files"))
        self.assertEqual(self.store.status(job)["state"], "failed")

    def test_account_check(self):
        job = self.job()
        s = self.supervisor(self.store, job)
        with (
            patch.object(op, "confirm", side_effect=lambda message, word, *args: word != "CLOSED"),
            self.assertRaises(wire.Refused),
        ):
            s.start()
        self.assertTrue(s.cluster.removed)
        self.assertEqual(self.store.status(job)["state"], "account-check")
        with self.assertRaises(wire.Refused):
            self.store.result(job)

    def test_mcp_protocol(self):
        def request(action, **args):
            params = {"name": "warren_agent_" + action, "arguments": args}
            message = {"method": "tools/call", "params": params, "jsonrpc": "2.0", "id": 1}
            return server.handle(self.store, message)

        result = request("start", provider="codex", commit=self.base, prompt="say hi")
        job = json.loads(result["content"][0]["text"])["id"]
        self.assertIn("pending", request("status", job=job)["content"][0]["text"])
        self.assertTrue(request("result", job=job)["isError"])
        self.assertIn("cancelled", request("cancel", job=job)["content"][0]["text"])
        self.assertTrue(
            request("start", provider="claude", commit=self.base, prompt="do it", path="/")[
                "isError"
            ]
        )
        for provider, prompt in (("api", "ask"), ("claude", "x" * 32769), ("codex", "")):
            self.assertTrue(
                request("start", provider=provider, commit=self.base, prompt=prompt)["isError"]
            )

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
        actual["status"] = {
            "phase": "Running",
            "containerStatuses": [{"ready": True, "restartCount": 0, "state": {"running": {}}}] * 2,
        }
        # Kubernetes omits false on non-pointer bool fields when serializing.
        mounts = actual["spec"]["containers"][0]["volumeMounts"]
        mounts[0].pop("readOnly", None)
        self.assertTrue(pod.observed(actual, obj, UID))
        writable_checks = copy.deepcopy(actual)
        writable_checks["spec"]["containers"][1]["volumeMounts"][0].pop("readOnly")
        with self.assertRaises(wire.Refused):
            pod.observed(writable_checks, obj, UID)
        with self.assertRaises(wire.Refused):
            pod.observed(actual, obj, "new")
        for key, val in (
            ("automountServiceAccountToken", True),
            ("hostNetwork", True),
            ("activeDeadlineSeconds", 12345),
            ("volumes", []),
        ):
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
