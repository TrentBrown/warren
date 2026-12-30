"""The last pre-stop observation can change readiness in either worker profile."""

import json
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path[:0] = [
    str(Path(__file__).resolve().parent),
    str(Path(__file__).resolve().parents[1]),
]
import test_uks_lifecycle
from pull_fixtures import PullCase
from test_uks_lifecycle import RECEIPT, terminal
from test_uks_profile import UID, pod
from wire import Refused


def unready(record):
    record["status"]["conditions"] = [{"type": "Ready", "status": "Unknown"}]
    return record


class Shutdown(unittest.TestCase):
    def setUp(self):
        self.worker = test_uks_lifecycle.Lifecycle().cluster()
        self.worker.guard = Mock()
        self.worker.args = Mock(side_effect=lambda *args: list(args))
        self.sleep = self.enterContext(patch("uks.time.sleep"))
        self.run = self.enterContext(patch("uks.sp.run"))

    def feed(self, *samples):
        self.worker.api.side_effect = [
            *(json.dumps(record).encode() for record in samples),
            RECEIPT,
            b"",
        ]

    def test_flapping_before_and_after_dispatch(self):
        pending = unready(pod())
        self.feed(
            pending,
            pod(),
            pending,
            pod(),
            pending,
            pod(),
            pod(),
            pod(),
            pending,
            terminal(),
        )
        self.assertTrue(self.worker.remove(UID))
        self.assertEqual(self.worker.guard.call_count, 3)
        self.run.assert_called_once()
        self.assertEqual(self.run.call_args.args[0][-2:], ["stop", UID])
        self.assertEqual(self.sleep.call_count, 5)

    def test_exit_at_recheck(self):
        self.feed(pod(), terminal(), terminal())
        self.assertTrue(self.worker.remove(UID))
        self.run.assert_not_called()

    def test_failure_at_recheck(self):
        self.feed(pod(), terminal(1), terminal(1))
        self.assertFalse(self.worker.remove(UID))
        self.run.assert_not_called()

    def test_node_change_after_recovery(self):
        changed = pod()
        changed["spec"]["nodeName"] = "another"
        self.feed(pod(), unready(pod()), pod(), changed)
        with self.assertRaises(Refused):
            self.worker.remove(UID)
        self.assertTrue(self.worker.observed.conflict)
        self.run.assert_not_called()

    def test_deadline_while_waiting(self):
        self.feed(pod(), unready(pod()))
        self.sleep.side_effect = TimeoutError
        with self.assertRaises(TimeoutError):
            self.worker.remove(UID)
        self.run.assert_not_called()
        self.assertEqual(self.worker.api.call_count, 2)

    def test_failed_guard_after_recovery(self):
        self.feed(pod(), unready(pod()), pod())
        self.worker.guard.side_effect = [None, Refused("isolation")]
        with self.assertRaisesRegex(Refused, "isolation"):
            self.worker.remove(UID)
        self.run.assert_not_called()

    def test_uncertain_stop(self):
        self.feed(pod(), unready(pod()), pod(), pod(), pod(), terminal())
        self.run.side_effect = TimeoutError
        with self.assertRaises(TimeoutError):
            self.worker.remove(UID)
        self.run.assert_called_once()
        self.assertEqual(self.worker.api.call_count, 4)

    def test_direct_commands_stay_strict(self):
        for action in ("serve", "check", "stop"):
            self.feed(unready(pod()))
            with self.assertRaises(Refused):
                self.worker.command(action)
        self.sleep.assert_not_called()
        self.worker.args.assert_not_called()


class PullShutdown(PullCase):
    def during_shutdown(self, *steps):
        read = self.pods.read
        remove = self.worker.remove
        samples = iter(steps)

        def scripted():
            step = next(samples, None)
            if step == "exit":
                self.pods.obj["status"] = terminal()["status"]
            raw = read()
            if step == "pending":
                return json.dumps(unready(json.loads(raw))).encode()
            if step == "drift":
                record = json.loads(raw)
                record["spec"]["nodeName"] = "another"
                return json.dumps(record).encode()
            return raw

        def wrapped(uid):
            with patch.object(self.pods, "read", scripted), patch("uks.time.sleep"):
                return remove(uid)

        self.worker.remove = wrapped

    def delivered(self, *actions):
        result = self.exercise()
        self.assertEqual(self.pods.calls, ["create", "check", *actions, "delete"])
        self.assertEqual(result["decisions"], ["CLOSED", "RELEASE"])
        self.assertIsNone(self.owner.uid())
        self.assertEqual(self.worker.journal.read()["phase"], "closed")
        self.assertFalse(self.store.get(self.remote.assignment)["reserved"])

    def test_flapping_then_stable(self):
        self.during_shutdown("ready", "pending", "pending", "ready", "pending")
        self.delivered("stop")

    def test_exit_during_recheck(self):
        self.during_shutdown("ready", "exit")
        self.delivered()

    def test_conflict_during_recheck(self):
        self.during_shutdown("ready", "pending", "ready", "drift")
        self.blocked()
        self.assertEqual(self.pods.calls, ["create", "check"])
        self.assertEqual(self.worker.journal.read()["phase"], "disputed")

    def test_lost_stop_response(self):
        self.during_shutdown("ready", "pending")
        command = self.pods.command

        def lost(action, uid):
            args = command(action, uid)
            if action == "stop":
                raise Refused("lost response")
            return args

        with patch.object(self.pods, "command", lost):
            self.blocked()
        self.assertEqual(self.pods.calls, ["create", "check", "stop"])


if __name__ == "__main__":
    unittest.main()
