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
from codex_fixtures import complete, open_thread, turn
from exercise import AFTER
from ledger import Ledger
from qualify import fixture, qualify
from test_qualification import UID, reply
from wire import Refused

from workspace import Workspace


def run(owner, *_):
    owner.driver.observed.set()
    conn = open_thread(owner, "direct")
    turn(conn)
    complete(conn)
    conn.detach()
    return {}


class Delivery(unittest.TestCase):
    def attempt(self, reason):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        repo = root / "fixture"
        base = fixture(repo)
        store = Ledger(root, "qualification", repo)
        self.addCleanup(store.db.close)
        target = Mock()
        target.create.return_value = target.identity.return_value = UID
        target.command.return_value = reply(AFTER)
        target.remove.return_value = reason != "exit"

        def approve(step, *_):
            if reason == "source" and step == "RELEASE":
                (repo / "index.html").write_text("changed")
            return True

        with patch("qualify.run_turn", side_effect=run), patch("transport.browse"):
            if reason:
                with self.assertRaises(Refused):
                    qualify(store, base, target, None, approve)
            else:
                qualify(store, base, target, None, approve)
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
