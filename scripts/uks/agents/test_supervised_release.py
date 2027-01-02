"""Synthetic approvals and isolated IPC. No account or cluster access."""

import subprocess as sp
import sys
import tempfile
import unittest
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import Mock, patch

A = Path(__file__).resolve().parent
sys.path[:0] = [str(A / "qualification"), str(A)]
from assignment_fixtures import Native
from codex_fixtures import Worker
from exercise import AFTER
from ledger import Ledger
from supervised import pilot
from supervised.fixture import prepare
from wire import Refused

CANARY = "private-test-account@example.invalid"


class Release(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.active = root / "active"
        prepare(root / "repo")
        self.store = Ledger(root / "state", "fixture", root / "repo")
        self.addCleanup(self.store.db.close)
        self.operator = Mock()
        self.session = Mock(closed=True, account=(CANARY, "plus"))
        self.operator.observe.return_value = True
        self.driver = Worker(self.store)
        self.driver.closed = self.driver.browser_checked = self.driver.clean_exit = True
        self.session.connector.return_value = self.connect

    @contextmanager
    def connect(self, uid, stopped):
        with (
            patch("assignment_fixtures.PROMPT", pilot.PROMPT),
            Native().connect(uid, stopped) as link,
        ):
            self.assertNotIn(self.session.account[0], repr(self.driver.files))
            self.driver.files["index.html"] = (0o644, AFTER)
            yield link

    def exercise(self, reject):
        with (
            patch.object(pilot, "RestrictedRemote") as target,
            patch.object(pilot, "Driver", return_value=self.driver),
            pilot.stage(
                self.store, self.active, self.session, self.operator
            ) as assignment,
        ):
            target.assert_called_once()
            target.return_value.bind.assert_called_once()
            h = assignment.host
            h.command(dict(op="start", **h.admission.profile(h.job)))
            private = self.operator.private
            private.confirm.side_effect = lambda stage, *_: stage != reject
            if reject == "observer":
                self.operator.observe.side_effect = lambda job, uid, stage: (
                    stage != "removed"
                )
            if reject == "late":

                def lose_observer(stage, *_):
                    if stage == "RELEASE":
                        self.operator.observe.return_value = False
                    return True

                private.confirm.side_effect = lose_observer
            with self.assertRaises(Refused):
                assignment.run()
            self.assertTrue(h.halted.is_set())
            self.assertEqual(self.store.get(h.job)["state"], "failed")
            self.assertEqual(self.store.get(h.job)["account_pending"], 1)
            self.assertEqual(self.driver.stops, 1)
            self.assertEqual(
                sp.check_output(
                    ["git", "branch", "--list", "warren/*"], cwd=self.store.repo
                ),
                b"",
            )
            with self.assertRaises(Refused):
                assignment.run()
            self.assertEqual(self.driver.starts, 1)
        with (
            self.assertRaises((Refused, FileExistsError)),
            pilot.stage(self.store, self.active, self.session, self.operator),
        ):
            self.fail()

    def test_lost_while_releasing(self):
        self.exercise("late")

    def test_pending_cancel(self):
        with (
            patch.object(pilot, "RestrictedRemote"),
            patch.object(pilot, "Driver", return_value=self.driver),
            pilot.stage(
                self.store, self.active, self.session, self.operator
            ) as assignment,
        ):
            h = assignment.host
            profile = h.admission.profile(h.job)
            self.assertFalse(h.command(dict(op="start", **profile))["account"])

            def cancel_during_check():
                state = h.command(dict(op="cancel", **profile))
                self.assertTrue(state["account"] and state["stop"])
                self.assertEqual(state["phase"], "cancelled")
                raise Refused()

            self.session.verify.side_effect = cancel_during_check
            with self.assertRaises(Refused):
                assignment.run()
            self.session.verify.assert_called_with()
            self.session.connector.assert_not_called()
            self.assertTrue(h.command(dict(op="inspect", **profile))["account"])
            self.store.confirm_account(h.job)
            self.assertFalse(h.command(dict(op="inspect", **profile))["account"])

    def test_closed(self):
        self.exercise("CLOSED")

    def test_release(self):
        self.exercise("RELEASE")

    def test_observation(self):
        self.exercise("observer")

    def test_supervision_preflight(self):
        self.operator.qualified.return_value = True
        with patch.object(pilot, "authenticated") as login:
            self.active.mkdir()
            with (
                self.assertRaises(Refused),
                pilot.supervise(self.store, self.active, self.operator),
            ):
                self.fail()
            self.active.rmdir()
            (self.store.root / "supervised-spent").touch()
            with (
                self.assertRaises(Refused),
                pilot.supervise(self.store, self.active, self.operator),
            ):
                self.fail()
            login.assert_not_called()

    def test_supervision_error(self):
        self.operator.qualified.return_value = True
        with patch.object(pilot, "authenticated", side_effect=ValueError(CANARY)):
            with (
                self.assertRaises(Refused) as failed,
                pilot.supervise(self.store, self.active, self.operator),
            ):
                self.fail()
            self.assertIsNone(failed.exception.__context__)
            self.assertNotIn(CANARY, str(failed.exception))

    def test_wrong_source(self):
        (Path(self.store.repo) / "index.html").write_text("changed")
        with self.assertRaises(Refused):
            pilot.fresh(self.store)


if __name__ == "__main__":
    unittest.main()
