"""Check failures after a completed turn must not strand verified clean workers."""

import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from codex_controller import PROFILE, Controller, request
from exercise import AFTER
from pull_fixtures import PullCase
from test_qualification import reply
from test_startup_readiness import Ordinary
from test_uks_lifecycle import terminal
from transport import Driver
from wire import Refused

from workspace import Workspace

LIMITS = {"total": 1, "codex": 1}


class PullCheck(PullCase):
    def inject(self, when, event):
        # The check has an initial identity read, a command guard and a final
        # identity read after the independent proof. Leave startup untouched.
        original, read = Driver.check, self.pods.read
        position = 0

        def scripted():
            nonlocal position
            position += 1
            if position != when:
                return read()
            if event == "unready":
                record = json.loads(read())
                record["status"]["conditions"] = [
                    {"type": "Ready", "status": "Unknown"}
                ]
                return json.dumps(record).encode()
            if event == "replacement":
                self.pods.obj["metadata"]["uid"] = (
                    "00000000-0000-0000-0000-000000000002"
                )
            else:
                self.pods.obj["status"] = terminal(int(event == "failure"))["status"]
            return read()

        def checking(driver, job, uid):
            self.pods.read = scripted
            return original(driver, job, uid)

        self.enterContext(patch.object(Driver, "check", checking))

    def capacity(self, state):
        row = self.store.get(self.remote.assignment)
        self.assertIsNone(row["result"])
        self.assertFalse(Workspace(row).git("for-each-ref", "refs/heads/warren/"))
        self.assertEqual(row["state"], state)
        other = request(self.store, "next-attempt", self.base)
        if state in ("failed", "cancelled"):
            self.assertFalse(row["reserved"])
            self.assertTrue(row["account_pending"])
            self.assertFalse(row["prompt"])
            self.assertIsNone(self.owner.uid())
            self.assertIsNone(self.pods.current())
            if hasattr(self.worker, "journal"):
                self.assertEqual(self.worker.journal.read()["phase"], "closed")
            self.store.reserve(other, LIMITS, PROFILE)
        else:
            self.assertTrue(row["reserved"])
            with self.assertRaisesRegex(Refused, "Capacity unavailable"):
                self.store.reserve(other, LIMITS, PROFILE)

    def rejected(self, when, event):
        self.inject(when, event)
        with self.assertRaises(Refused):
            self.exercise()
        self.confirm.assert_not_called()
        checks = ["check"] if when == 3 else []
        stops = ["stop"] if event == "unready" else []
        self.assertEqual(self.pods.calls, ["create", *checks, *stops, "delete"])
        self.capacity("failed")

    def test_unready_at_entry(self):
        self.rejected(1, "unready")

    def test_unready_at_guard(self):
        self.rejected(2, "unready")

    def test_unready_after_proof(self):
        self.rejected(3, "unready")

    def test_exit_at_entry(self):
        self.rejected(1, "success")

    def test_exit_at_guard(self):
        self.rejected(2, "success")

    def test_exit_after_proof(self):
        self.rejected(3, "success")

    def test_failure_at_entry(self):
        self.rejected(1, "failure")

    def test_failure_at_guard(self):
        self.rejected(2, "failure")

    def test_failure_after_proof(self):
        self.rejected(3, "failure")

    def test_replacement_after_proof(self):
        self.inject(3, "replacement")
        self.blocked()
        self.assertEqual(self.pods.calls, ["create", "check"])
        self.capacity("cleanup-required")

    def test_invalid_browser_result(self):
        command = self.pods.command

        def corrupt(action, uid):
            cmd = command(action, uid)
            return (
                reply(AFTER, uid=uid, corrupt_page=True) if action == "check" else cmd
            )

        self.pods.command = corrupt
        with self.assertRaises(Refused):
            self.exercise()
        self.confirm.assert_not_called()
        self.capacity("failed")

    def test_cancel_at_check(self):
        def cancel(driver, job, uid):
            self.store.cancel(job)
            raise Refused("Cancelled")

        with patch.object(Driver, "check", cancel), self.assertRaises(Refused):
            self.exercise()
        self.confirm.assert_not_called()
        self.capacity("cancelled")

    def test_incomplete_removal_record(self):
        emit = Controller.event

        def interrupt(controller, kind, *args):
            if kind == "removed":
                raise InterruptedError
            emit(controller, kind, *args)

        with (
            patch.object(Controller, "event", interrupt),
            self.assertRaises(InterruptedError),
        ):
            self.exercise()
        self.confirm.assert_not_called()
        self.capacity("cleanup-required")

    def test_no_finish_retry_after_approval_started(self):
        self.confirm.side_effect = lambda *_: False
        with patch.object(self.store, "finish", side_effect=InterruptedError) as finish:
            with self.assertRaises(InterruptedError):
                self.exercise()
            finish.assert_called_once()
        self.confirm.assert_called_once()
        self.capacity("account-check")


class OrdinaryCheck(PullCheck):
    def setUp(self):
        super().setUp()
        self.remote.worker = self.worker = Ordinary(self.pods)


if __name__ == "__main__":
    unittest.main()
