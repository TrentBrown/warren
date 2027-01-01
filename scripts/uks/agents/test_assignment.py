"""Real controller and Git, deterministic native frames and memory-only executor."""

import json
import sys
import time
import unittest
from dataclasses import replace
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from assignment.channel import Host, listen, snapshot
from assignment.operator import execute
from assignment_fixtures import Native, approval
from codex_fixtures import Project, Worker
from session_fixtures import git
from wire import REPORT, Refused


class Suite(Project):
    def setUp(self):
        super().setUp()
        self.worker = Worker(self.store)
        self.native = Native()
        self.grant = approval(self.base)

    def start(self):
        host = Host(self.store, self.grant)
        params = dict(op="start", **self.grant.profile(host.job))
        host.command(params.copy())
        with self.assertRaises(Refused):
            host.command(params)
        return host

    def test_approvals(self):
        for key in (
            "isolated",
            "subscription_only",
            "paid_fallbacks_off",
            "capacity_confirmed",
        ):
            with self.assertRaises(Refused):
                Host(self.store, replace(self.grant, **{key: False}))
        self.assertEqual(
            self.store.db.execute("SELECT COUNT(*) FROM sessions").fetchone()[0], 0
        )

    def test_failed_check(self):
        host = self.start()
        self.worker.exit = 1
        with self.assertRaises(Refused):
            execute(host, self.worker, self.native.connect, lambda *_: True)
        self.assertTrue(snapshot(self.store, host.job)["account"])
        self.assertEqual(self.worker.stops, 1)

    def test_no_subscription(self):
        host = self.start()
        self.native.subscription_only = False
        with self.assertRaises(Refused):
            execute(host, self.worker, self.native.connect, lambda *_: True)
        self.assertEqual(self.store.get(host.job)["state"], "failed")

    def test_long_stream(self):
        host = self.start()
        self.native.deltas = 4100
        execute(host, self.worker, self.native.connect, lambda *_: True)
        self.assertEqual(self.store.get(host.job)["state"], "complete")

    def assert_refused_turn(self):
        host = self.start()
        with self.assertRaises(Refused):
            execute(host, self.worker, self.native.connect, lambda *_: True)
        self.assertEqual(self.store.get(host.job)["state"], "failed")
        self.assertEqual(self.worker.stops, 1)

        # Refuse on the first frame. A later command must never decide this test.
        self.assertTrue(self.native.started)
        self.assertFalse(hasattr(self.native, "reported"))

    def test_wrong_start(self):
        self.native.start_id = "different"
        self.assert_refused_turn()

    def test_bad_start(self):
        self.native.start_status = "failed"
        self.assert_refused_turn()

    def test_failed_turn(self):
        host = self.start()
        self.native.fail = True
        with self.assertRaises(Refused):
            execute(host, self.worker, self.native.connect, lambda *_: True)
        self.assertEqual(self.worker.stops, 1)

    def test_refused_release(self):
        host = self.start()
        with self.assertRaises(Refused):
            execute(
                host,
                self.worker,
                self.native.connect,
                lambda step, *_: step == "CLOSED",
            )
        self.assertFalse(snapshot(self.store, host.job)["account"])
        self.assertEqual(self.store.get(host.job)["state"], "failed")

    def test_cleanup_required(self):
        host = self.start()
        self.worker.gone = False
        with self.assertRaises(Refused):
            execute(host, self.worker, self.native.connect, lambda *_: True)
        self.assertEqual(self.store.get(host.job)["state"], "cleanup-required")
        self.assertTrue(self.store.get(host.job)["reserved"])

    def test_cancel_after_release(self):
        host = self.start()
        release = self.store.release

        def race(job):
            release(job)
            with self.assertRaises(Refused):
                self.store.cancel(job)

        self.store.release = race
        execute(host, self.worker, self.native.connect, lambda *_: True)
        self.assertEqual(self.store.get(host.job)["state"], "complete")


class Controlled(Native):
    def __init__(self, worker, root):
        self.worker, self.root = worker, root
        self.deltas = 1

    def read(self):
        (self.root / "running").touch()
        limit = time.monotonic() + 20
        while not (self.root / "continue").exists():
            assert time.monotonic() < limit
            time.sleep(0.02)
        self.worker.files["existing"] = (0o644, b"delivered")
        self.worker.files[REPORT] = (0o644, b"private-git-report")
        return super().read()


def lab(root):
    case = Suite()
    case.setUp()
    try:
        host = Host(case.store, case.grant)
        path = root / "controller"
        with listen(host, path):
            info = dict(socket=str(path), **case.grant.profile(host.job))
            initial = list(case.store.db.iterdump())
            staged = root / "profile.tmp"
            staged.write_text(json.dumps(info))
            staged.rename(root / "profile")
            limit = time.monotonic() + 20
            while not (root / "refusals").exists():
                assert time.monotonic() < limit
                time.sleep(0.02)
            assert not host.accepted.is_set()
            assert initial == list(case.store.db.iterdump())
            (root / "unchanged").touch()
            assert host.accepted.wait(20)
            try:
                result = execute(
                    host,
                    case.worker,
                    Controlled(case.worker, root).connect,
                    lambda *_: True,
                )
                assert git(case.repo, "rev-parse", result["branch"]) == result["commit"]
                assert (
                    git(case.repo, "show", result["commit"] + ":existing")
                    == "delivered"
                )
            except Refused:
                row = case.store.get(host.job)
                assert row["state"] == "cancelled" and not row["result"]
                assert not git(case.repo, "branch", "--list", "warren/*")
                case.store.confirm_account(host.job)
            assert case.worker.starts == case.worker.stops == 1
            assert git(case.repo, "rev-parse", "HEAD") == case.base
            (root / "finished").touch()
            assert sys.stdin.readline().strip() == "stop"
    finally:
        case.doCleanups()


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "lab":
        lab(Path(sys.argv[2]))
    else:
        unittest.main()
