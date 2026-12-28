"""Offline acceptance tests for Warren's interactive UKS controller."""

import subprocess as sp
import sys
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import wire
from session_fixtures import LIMITS, SessionFixture, git

import supervisor as op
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
        self.assertEqual(self.store.status(job)["state"], "failed")
        self.assertTrue(self.store.status(job)["account_pending"])
        self.assertFalse(self.store.get(job)["reserved"])
        with self.assertRaises(wire.Refused):
            self.store.result(job)


if __name__ == "__main__":
    unittest.main()
