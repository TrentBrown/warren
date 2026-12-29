"""Reopen the ledger at known and ambiguous cleanup boundaries."""

import sys
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from pull_fixtures import PullCase
from pull_recovery import Journal
from test_uks_profile import IMAGE, UID
from wire import Refused

from workspace import Workspace


class Restart(PullCase):
    def assert_retired(self):
        row = self.store.get(self.remote.assignment)
        self.assertEqual(row["state"], "failed")
        self.assertFalse(row["reserved"])
        self.assertTrue(row["account_pending"])
        self.assertIsNone(self.owner.uid())
        self.assertIsNone(row["result"])
        self.assertFalse(Workspace(row).git("for-each-ref", "refs/heads/warren/"))
        self.confirm.assert_not_called()
        with self.assertRaises(Refused):
            self.restart()

    def test_cancel_after_intent_retires_only_the_unsent_assignment(self):
        move = Journal.move

        def cancel(journal, previous, phase, **kwargs):
            move(journal, previous, phase, **kwargs)
            if phase == "submitted":
                self.store.cancel(journal.policy.job)

        with patch.object(Journal, "move", cancel):
            self.blocked()
        self.assertFalse(self.pods.calls)
        self.assertIsNone(self.owner.uid())
        self.restart()
        row = self.store.get(self.remote.assignment)
        self.assertEqual(row["state"], "cancelled")
        self.assertFalse(row["reserved"])
        self.assertTrue(row["account_pending"])
        self.assertIsNone(row["result"])
        self.assertFalse(self.pods.calls)
        self.confirm.assert_not_called()

    def test_reopen_before_pod_send(self):
        with (
            patch.object(self.worker, "check_owner", side_effect=Refused()),
            patch.object(self.worker, "release", side_effect=Refused()),
        ):
            self.blocked()
        self.assertTrue(self.owner.uid())
        self.assertFalse(self.pods.calls)
        self.restart()
        self.assert_retired()

    def test_reopen_after_verified_removal(self):
        with patch.object(self.worker, "release", side_effect=Refused()):
            self.blocked()
        self.assertTrue(self.owner.uid())
        self.assertIsNone(self.pods.current())
        calls = self.pods.calls.copy()
        self.restart()
        self.assertEqual(calls, self.pods.calls)
        self.assert_retired()

    def test_reopen_after_secret_cleanup(self):
        release = self.worker.release

        def interrupted():
            release()
            raise Refused()

        self.worker.release = interrupted
        self.blocked()
        self.assertIsNone(self.owner.uid())
        with patch.object(self.owner, "delete", side_effect=AssertionError()):
            self.restart()
        self.assert_retired()

    def test_changed_identity_does_not_authorize_recovery(self):
        with patch.object(self.worker, "release", side_effect=Refused()):
            self.blocked()
        with self.assertRaises(Refused):
            self.restart(image=IMAGE[:-1] + "b")
        self.owner._secret["metadata"]["uid"] = UID
        with self.assertRaises(Refused):
            self.restart()
        self.assertEqual(self.owner.uid(), UID)
        self.assertTrue(self.store.get(self.remote.assignment)["reserved"])

    def test_reopen_with_disputed_pod(self):
        self.pods.delete = lambda _: b'{"kind":"Status","status":"Failure"}'
        self.blocked()
        self.pods.obj = None
        with self.assertRaises(Refused):
            self.restart()
        self.assertTrue(self.store.get(self.remote.assignment)["reserved"])


if __name__ == "__main__":
    unittest.main()
