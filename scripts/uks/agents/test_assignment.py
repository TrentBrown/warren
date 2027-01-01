"""Real controller and Git, deterministic native frames and memory-only executor."""

import json
import sys
import time
import unittest
from contextlib import contextmanager
from dataclasses import replace
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from assignment.channel import Host, listen, snapshot
from assignment.operator import Admission, execute
from codex_fixtures import Project, Worker
from session_fixtures import git
from wire import Refused

PROMPT = "Implement the approved disposable page change"
RUN = "run_0123456789ab"


def approval(base):
    return Admission(
        run=RUN,
        base=base,
        prompt=PROMPT,
        subscription_only=True,
        capacity_confirmed=True,
        paid_fallbacks_off=True,
        isolated=True,
    )


class Native:
    subscription_only = True
    remote_only = True
    fail = False

    @contextmanager
    def connect(self, uid, stopped):
        assert not stopped()
        self.environment = uid
        yield self

    def rpc(self, frame):
        args = frame["params"]
        env = [{"environmentId": self.environment, "cwd": "/work/A"}]
        assert args["environments"] == env
        if frame["method"] == "thread/start":
            return {
                "id": 1,
                "result": {
                    "thread": {
                        "id": "thread",
                        "status": {"type": "idle"},
                        "environments": env,
                        "cwd": "/work/A",
                    }
                },
            }
        assert args["input"] == [{"type": "text", "text": PROMPT}]
        assert args["threadId"] == "thread"
        return {"id": 2, "result": {"turn": {"id": "turn", "status": "inProgress"}}}

    def read(self):
        state = "failed" if self.fail else "completed"
        return {
            "method": "turn/completed",
            "params": {"threadId": "thread", "turn": {"id": "turn", "status": state}},
        }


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

    def read(self):
        (self.root / "running").touch()
        limit = time.monotonic() + 20
        while not (self.root / "continue").exists():
            assert time.monotonic() < limit
            time.sleep(0.02)
        self.worker.files["existing"] = (0o644, b"delivered")
        return super().read()


def lab(root):
    case = Suite()
    case.setUp()
    try:
        host = Host(case.store, case.grant)
        path = root / "controller"
        with listen(host, path):
            info = dict(socket=str(path), **case.grant.profile(host.job))
            (root / "profile").write_text(json.dumps(info))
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
