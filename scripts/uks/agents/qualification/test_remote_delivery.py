"""Exercise both remote observations and their teardown through the ledger."""

import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from codex_controller import request
from exercise import AFTER
from ledger import Ledger
from qualify import fixture, qualify
from remote_browser import Pair
from test_delivery import run
from test_pair import OTHER
from test_qualification import UID, reply
from uks import UKS
from wire import Refused

from workspace import Workspace


class RemoteDelivery(unittest.TestCase):
    def assignment(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        state = Path(tmp.name)
        repo = state / "repo"
        base = fixture(repo)
        store = Ledger(state, "qualification", repo)
        self.addCleanup(store.db.close)
        common = {"context": "example", "sha256": "hash", "verified": {}}
        profiles = [dict(common, image="a@a"), dict(common, image="b@b")]
        with patch("uks.profile", side_effect=profiles), patch.object(UKS, "guard"):
            pair = Pair(None, None, state)
        return state, base, store, pair

    def test_unpaired_target_cannot_start(self):
        _, base, store, pair = self.assignment()
        for target in (pair.worker, pair.browser, Mock(browser=Path(sys.executable))):
            with self.assertRaises(Refused):
                qualify(store, base, target, None, Mock())
        self.assertIsNone(store.db.execute("SELECT * FROM sessions").fetchone())

    def check_submission(self, stage):
        _, base, store, pair = self.assignment()
        reserve = store.reserve

        def cancel():
            store.cancel(pair.assignment)

        def reserve_then_cancel(*args):
            reserve(*args)
            cancel()

        def lost(*args, **kwargs):
            cancel()
            raise TimeoutError()

        if stage == "reserved":
            store.reserve = reserve_then_cancel
        pair.worker.guard = Mock(side_effect=cancel if stage == "policy" else None)
        pair.worker.api = Mock(side_effect=lost)
        pair.browser.create = Mock()
        sent = stage == "sent"
        with self.assertRaises(Refused):
            qualify(store, base, pair, None, Mock())
        self.assertEqual(pair.worker.api.call_count, int(sent))
        pair.browser.create.assert_not_called()
        row = store.get(pair.assignment)
        self.assertTrue(row["stop"])
        self.assertEqual(bool(row["reserved"]), sent)
        self.assertEqual(row["state"], "cleanup-required" if sent else "cancelled")
        self.assertIsNone(row["result"])
        with self.assertRaises(Refused):
            pair.create(pair.assignment)
        next_job = request(store, "next", base)
        caps = {"total": 1, "codex": 1}
        if sent:
            with self.assertRaises(Refused):
                reserve(next_job, caps, row["profile"])
        else:
            reserve(next_job, caps, row["profile"])

    def test_fenced_and_uncertain_submission(self):
        for stage in ("reserved", "policy", "sent"):
            with self.subTest(stage=stage):
                self.check_submission(stage)

    def test_cancel_during_worker_admission(self):
        _, base, store, pair = self.assignment()

        def create(job, *, before_send):
            before_send()
            pair.worker.job, pair.worker.uid = job, UID
            return UID

        def ready():
            store.cancel(pair.worker.job)
            return UID

        pair.worker.create = create
        pair.worker.identity = ready
        pair.worker.remove = Mock(return_value=True)
        pair.browser.create = Mock()
        with self.assertRaises(Refused):
            qualify(store, base, pair, None, Mock())
        pair.browser.create.assert_not_called()
        pair.worker.remove.assert_called_once_with(UID)
        row = store.get(pair.worker.job)
        self.assertFalse(row["reserved"])
        self.assertEqual(row["state"], "cancelled")

    def attempt(self, fault):
        state, base, store, pair = self.assignment()
        order = []

        def create(target, job, *, before_send=None):
            if before_send:
                before_send()
            target.job = job
            target.uid = UID if target is pair.worker else OTHER
            return target.uid

        def exercise(owner, *_):
            owner.driver.observe(AFTER)
            return run(owner)

        def remove(target, uid):
            self.assertEqual(target.uid, uid)
            order.append(uid)
            return fault != uid

        def invoke(*args):
            self.assertEqual(args[-2:], ("observe", OTHER))
            order.append("probe")
            uid = UID if fault == f"stale-{len(order)}" else OTHER
            code = (
                "import sys; data=sys.stdin.buffer.read(); "
                f"assert data[32:]=={AFTER!r}; "
                f"sys.stdout.buffer.write(data[:32]+{uid.encode()!r}+b'\\nPASS\\n')"
            )
            return [sys.executable, "-IB", "-c", code]

        pair.worker.command = Mock(return_value=reply(AFTER))
        pair.browser.args = invoke
        with (
            patch.object(UKS, "create", create),
            patch.object(UKS, "identity", lambda pod: pod.uid),
            patch.object(UKS, "remove", remove),
            patch("qualify.run_turn", side_effect=exercise),
            patch("transport.browse", side_effect=AssertionError("local fallback")),
        ):
            if fault:
                with self.assertRaises(Refused):
                    qualify(store, base, pair, None, lambda *_: True)
            else:
                result = qualify(store, base, pair, None, lambda *_: True)
                self.assertEqual(result["events"][-2:], ["removed", "delivered"])
        count = 1 if fault == "stale-1" else 2
        self.assertEqual(order, ["probe"] * count + [UID, OTHER])
        receipt = state / f"{pair.worker.job}.browser-created.json"
        self.assertEqual(json.loads(receipt.read_text()), pair.receipt())
        row = store.get(pair.worker.job)
        refs = Workspace(row).git("for-each-ref", "refs/heads/warren/")
        self.assertEqual(bool(refs), not fault)
        if fault in ("stale-1", "stale-2"):
            self.assertTrue(row["reserved"])

    def test_only_matching_proof_and_two_clean_exits_deliver(self):
        for fault in (None, "stale-1", "stale-2", UID, OTHER):
            with self.subTest(fault=fault):
                self.attempt(fault)


if __name__ == "__main__":
    unittest.main()
