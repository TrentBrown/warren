"""Check the operator's final release decision with real Git and controller logic."""

import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path[:0] = [
    str(Path(__file__).resolve().parent),
    str(Path(__file__).resolve().parents[1]),
]
from codex_controller import request
from codex_fixtures import complete, open_thread, turn
from exercise import AFTER
from ledger import Ledger
from qualify import Approval, fixture, qualify
from targets import Local
from test_qualification import IMAGE_ID, local_target, reply
from wire import Refused

from workspace import Workspace


def run(owner, *_):
    owner.driver.closed = owner.driver.turn_verified = True
    conn = open_thread(owner, "direct")
    turn(conn)
    complete(conn)
    conn.detach()
    return {}


class LocalAdmission(unittest.TestCase):
    def test_cancel_after_reservation(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            repo = root / "repo"
            base = fixture(repo)
            store = Ledger(root, "qualification", repo)
            self.addCleanup(store.db.close)
            target = Local(IMAGE_ID)
            reserve = store.reserve

            def cancel(job, *args):
                reserve(job, *args)
                store.cancel(job)

            with patch.object(store, "reserve", cancel), self.assertRaises(Refused):
                qualify(
                    store, base, target, None, Approval(confirm=Mock(), consent=True)
                )
            row = store.get(target.assignment)
            self.assertEqual(row["state"], "cancelled")
            self.assertFalse(row["reserved"])
            self.assertFalse((root / "work").exists())
            with self.assertRaises(Refused):
                target.create(target.assignment)
            another = request(store, "another", base)
            reserve(another, {"total": 1, "codex": 1}, row["profile"])

    def test_no_unbound_foreign_or_uncertain_receipt(self):
        target = Local(IMAGE_ID)
        with self.assertRaises(Refused):
            target.fence("job")
        target.bind("job", lambda: True)
        with self.assertRaises(Refused):
            target.fence("another")
        with (
            patch("targets.docker", side_effect=TimeoutError),
            self.assertRaises(TimeoutError),
        ):
            target.create("job")
        self.assertTrue(target.submitted)
        with self.assertRaises(Refused):
            target.fence("job")


class Delivery(unittest.TestCase):
    def attempt(self, reason):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        repo = root / "fixture"
        base = fixture(repo)
        store = Ledger(root, "qualification", repo)
        self.addCleanup(store.db.close)
        target = local_target()
        target.command.return_value = reply(AFTER)
        target.remove.return_value = reason != "exit"

        def approve(step, *_):
            if reason == "source" and step == "RELEASE":
                (repo / "index.html").write_text("changed")
            return True

        with patch("qualify.run_turn", side_effect=run):
            if reason:
                with self.assertRaises(Refused):
                    qualify(
                        store,
                        base,
                        target,
                        None,
                        Approval(confirm=approve, consent=True),
                    )
            else:
                qualify(
                    store, base, target, None, Approval(confirm=approve, consent=True)
                )
        row = store.db.execute("SELECT * FROM sessions").fetchone()
        self.assertFalse(row["reserved"])
        self.assertEqual(row["state"], "failed" if reason else "complete")
        self.assertEqual(bool(row["result"]), not reason)
        refs = Workspace(row).git("for-each-ref", "refs/heads/warren/")
        self.assertEqual(bool(refs), not reason)

    def test_source_changed_at_release(self):
        self.attempt("source")

    def test_failed_shutdown(self):
        self.attempt("exit")

    def test_clean_delivery(self):
        self.attempt(None)


if __name__ == "__main__":
    unittest.main()
