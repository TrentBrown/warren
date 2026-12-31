"""Exercise the full admission wait and subsequent delivery in both profiles."""

import json
import sys
import unittest
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import call, patch

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from cluster import timeout
from pull_fixtures import PullCase
from test_delivery import run
from test_uks_lifecycle import terminal
from test_uks_profile import IMAGE
from uks import UKS
from wire import Refused

from workspace import Workspace


class Ordinary(UKS):
    """Drive the ordinary worker through the same in-memory Pod transport."""

    def __init__(self, pods):
        self.pods = pods
        with patch("uks.profile", return_value={"image": IMAGE}):
            super().__init__(None)

    def confirm_absent(self):
        assert self.pods.current() is None

    def api(self, verb, kind, *args, body=None):
        if verb == "create":
            return self.pods.create(body)
        if verb == "delete":
            return self.pods.delete(body["preconditions"]["uid"])
        if (verb, kind) == ("get", "pod"):
            return self.pods.read()
        assert (verb, kind) == ("get", "networkpolicies.networking.k8s.io")
        return self.pods.network()

    def _command_args(self, action, uid):
        return self.pods.command(action, uid)


class PullStartup(PullCase):
    def setUp(self):
        super().setUp()
        self.window = None
        self.deadline = self.enterContext(patch("uks.timeout", wraps=self.timed))
        self.sleep = self.enterContext(patch("uks.time")).sleep
        self.turn = self.enterContext(patch("pull_fixtures.run", wraps=run))

    @contextmanager
    def timed(self, seconds):
        with timeout(seconds):
            self.window = seconds
            try:
                yield
            finally:
                self.window = None

    def samples(self, *steps):
        sequence = iter(steps)
        self.reads = []
        read = self.pods.read

        def scripted():
            raw = read()
            if not raw or json.loads(raw)["status"]["phase"] == "Pending":
                return raw  # Creation receipt is not a readiness check.
            step = next(sequence, "ready")
            self.reads.append((step, self.window))
            record = json.loads(raw)
            if step == "pending":
                record["status"]["conditions"] = [
                    {"type": "Ready", "status": "Unknown"}
                ]
            elif step == "drift":
                record["spec"]["nodeName"] = "replacement"
            elif step == "exit":
                self.pods.obj["status"] = record["status"] = terminal(1)["status"]
            return json.dumps(record).encode()

        self.pods.read = scripted

    def delivered(self, *steps):
        self.samples(*steps)

        def start(*args):
            self.assertEqual(self.reads, [(step, 120) for step in steps])
            self.assertIsNone(self.window)
            self.assertEqual(self.deadline.call_args_list, [call(120)])
            return run(*args)

        self.turn.side_effect = start
        result = self.exercise()
        self.turn.assert_called_once()
        self.assertEqual(self.sleep.call_count, steps.count("pending"))
        self.assertEqual(self.pods.calls, ["create", "check", "stop", "delete"])
        self.assertEqual(result["events"].count("ready"), 1)
        self.assertEqual(result["decisions"], ["CLOSED", "RELEASE"])
        self.assertFalse(self.store.get(self.remote.assignment)["reserved"])
        self.assertIsNone(self.owner.uid())

    def test_immediately_ready(self):
        self.delivered("ready", "ready")

    def test_pending_first(self):
        self.delivered("pending", "ready", "ready")

    def test_pending_confirmation(self):
        self.delivered("ready", "pending", "ready", "ready")

    def test_repeated_disagreement(self):
        self.delivered(
            "ready", "pending", "pending", "ready", "pending", "ready", "ready"
        )

    def test_binding_changed_before_confirmation(self):
        self.samples("ready", "pending", "ready", "drift")
        self.blocked()
        self.turn.assert_not_called()
        self.assertTrue(self.worker.observed.conflict)
        self.assertEqual(self.pods.calls, ["create"])
        self.assert_submission_held()

    def test_never_ready(self):
        self.samples("pending")
        self.sleep.side_effect = TimeoutError
        self.blocked()
        self.turn.assert_not_called()
        self.assertEqual(self.pods.calls, ["create"])
        self.assert_submission_held()

    def failed_after_binding(self, error, *actions):
        with self.assertRaises(error):
            self.exercise()
        self.turn.assert_not_called()
        self.confirm.assert_not_called()
        self.assertEqual(self.pods.calls, ["create", *actions, "delete"])
        row = self.store.get(self.remote.assignment)
        self.assertEqual(row["state"], "failed")
        self.assertFalse(row["reserved"])
        self.assertIsNone(row["result"])
        self.assertFalse(Workspace(row).git("for-each-ref", "refs/heads/warren/"))
        self.assertIsNone(self.owner.uid())

    def test_timeout_after_first_ready(self):
        self.samples("ready", "pending", "ready", "pending")
        self.sleep.side_effect = [None, TimeoutError]
        self.failed_after_binding(TimeoutError, "stop")
        self.assertEqual(self.deadline.call_args_list, [call(120), call(100)])

    def test_terminal_during_confirmation(self):
        self.samples("ready", "pending", "ready", "exit")
        self.failed_after_binding(Refused)
        self.sleep.assert_called_once_with(1)

    def test_direct_command_after_admission_is_strict(self):
        self.samples("ready", "ready", "pending")

        def start(*_):
            self.worker.command("serve")
            self.fail("An unready worker must refuse exec")

        self.turn.side_effect = start
        with self.assertRaises(Refused):
            self.exercise()
        self.turn.assert_called_once()
        self.sleep.assert_not_called()
        self.assertEqual(self.pods.calls, ["create", "stop", "delete"])
        self.confirm.assert_not_called()


class OrdinaryStartup(PullStartup):
    def setUp(self):
        super().setUp()
        self.remote.worker = self.worker = Ordinary(self.pods)


if __name__ == "__main__":
    unittest.main()
