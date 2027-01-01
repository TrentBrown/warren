"""Inject faults at the actual controller delivery boundaries using disposable Git."""

import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from codex_fixtures import complete, open_thread, turn
from exercise import AFTER
from ledger import Ledger
from qualify import Approval, fixture, qualify
from test_delivery import run
from test_qualification import local_target, reply
from wire import Refused

from workspace import Workspace


class Release(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        repo = root / "repo"
        self.base = fixture(repo)
        self.store = Ledger(root, "qualification", repo)
        self.addCleanup(self.store.db.close)
        self.target = local_target()
        self.target.command.return_value = reply(AFTER)

    def refs(self):
        row = self.store.get(self.target.assignment)
        self.assertIsNone(row["result"])
        return Workspace(row).git(
            "for-each-ref", "--format=%(objectname)", "refs/heads/warren/"
        )

    def attempt(self, *, respond=lambda *_: True, simulate=run, error=Refused):
        with patch("qualify.run_turn", side_effect=simulate), self.assertRaises(error):
            qualify(
                self.store,
                self.base,
                self.target,
                None,
                Approval(confirm=respond, consent=True),
            )

    def test_closed_declined(self):
        self.attempt(respond=lambda step, *_: step != "CLOSED")
        self.assertFalse(self.refs())
        self.assertTrue(self.store.get(self.target.assignment)["account_pending"])

    def test_release_declined(self):
        self.attempt(respond=lambda step, *_: step != "RELEASE")
        self.assertFalse(self.refs())
        self.assertFalse(self.store.get(self.target.assignment)["account_pending"])

    def drift_during_git(self, command):
        original = Workspace.git

        def change(ws, *args, **kwargs):
            value = original(ws, *args, **kwargs)
            if args[0] == command:
                (Path(ws.repo) / "index.html").write_bytes(b"concurrent edit")
            return value

        with patch.object(Workspace, "git", change):
            self.attempt()
        row = self.store.get(self.target.assignment)
        self.assertEqual(row["state"], "failed")
        self.assertIsNone(row["result"])
        self.assertFalse(row["reserved"])

    def test_drift_during_commit_blocks_ref(self):
        self.drift_during_git("commit-tree")
        self.assertFalse(self.refs())

    def test_drift_during_update_ref_keeps_ambiguous_branch(self):
        self.drift_during_git("update-ref")
        self.assertTrue(self.refs())

    def test_cancel_at_release(self):
        release = self.store.release

        def cancel(job):
            self.store.cancel(job)
            release(job)

        with patch.object(self.store, "release", cancel):
            self.attempt()
        self.assertFalse(self.refs())

    def test_conflict_preserves_original(self):
        def conflict(step, job, _):
            if step == "RELEASE":
                ws = Workspace(self.store.get(job))
                ws.git("update-ref", ws.branch, self.base)
            return True

        self.attempt(respond=conflict, error=subprocess.CalledProcessError)
        self.assertEqual(self.refs().decode().strip(), self.base)

    def test_readback_mismatch_never_delivers(self):
        original = Workspace.git

        def wrong(ws, *args, **kwargs):
            if args == ("rev-parse", ws.branch):
                return self.base.encode()
            return original(ws, *args, **kwargs)

        with patch.object(Workspace, "git", wrong):
            self.attempt()
        self.assertTrue(self.refs())

    def test_crash_after_ref_creation(self):
        with patch.object(self.store, "finish", side_effect=InterruptedError):
            self.attempt(error=InterruptedError)
        self.assertTrue(self.refs())
        row = self.store.get(self.target.assignment)
        self.assertEqual(row["state"], "publishing")
        self.assertTrue(row["reserved"])

    def test_attached_model(self):
        def attached(owner, *_):
            conn = open_thread(owner, "direct")
            turn(conn)
            complete(conn)
            owner.driver.closed = owner.driver.turn_verified = True

        self.attempt(simulate=attached)
        self.target.command.assert_not_called()
        self.assertFalse(self.refs())

    def test_forwarder_running(self):
        def busy(owner, *_):
            run(owner)
            owner.driver.forwarding.set()

        self.attempt(simulate=busy)
        self.target.command.assert_not_called()
        self.assertFalse(self.refs())
        self.assertTrue(self.store.get(self.target.assignment)["reserved"])

    def test_missing_shutdown(self):
        def unknown(owner, *_):
            run(owner)
            owner.driver.closed = False

        self.attempt(simulate=unknown)
        self.target.command.assert_not_called()
        self.assertFalse(self.refs())


if __name__ == "__main__":
    unittest.main()
