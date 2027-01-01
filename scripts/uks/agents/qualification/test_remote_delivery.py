"""Exercise admission, cancellation and delivery with one remote worker."""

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
from qualification_profile import GUARDS
from qualify import Approval, fixture, qualify
from targets import Remote
from test_delivery import run
from test_qualification import UID, reply
from uks import UKS
from wire import Refused


class RemoteDelivery(unittest.TestCase):
    def assignment(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        state = Path(tmp.name)
        repo = state / "repo"
        base = fixture(repo)
        store = Ledger(state, "qualification", repo)
        self.addCleanup(store.db.close)
        common = {
            "context": "example",
            "sha256": "hash",
            "verified": dict.fromkeys(GUARDS, True),
        }
        settings = dict(common, image="a@a")
        with patch("uks.profile", return_value=settings), patch.object(UKS, "guard"):
            remote = Remote(None)
        return state, base, store, remote

    def test_raw_pod_cannot_bypass_creation_fence(self):
        _, base, store, remote = self.assignment()
        for target in (remote.worker, Mock()):
            with self.assertRaises(Refused):
                qualify(
                    store, base, target, None, Approval(confirm=Mock(), consent=True)
                )
        self.assertIsNone(store.db.execute("SELECT * FROM sessions").fetchone())

    def check_submission(self, stage):
        _, base, store, remote = self.assignment()
        reserve = store.reserve

        def cancel():
            store.cancel(remote.assignment)

        def reserve_then_cancel(*args):
            reserve(*args)
            cancel()

        def lost(*args, **kwargs):
            cancel()
            raise TimeoutError()

        if stage == "reserved":
            store.reserve = reserve_then_cancel
        remote.worker.guard = Mock(side_effect=cancel if stage == "policy" else None)
        remote.worker.api = Mock(side_effect=lost)
        sent = stage == "sent"
        with self.assertRaises(Refused):
            qualify(store, base, remote, None, Approval(confirm=Mock(), consent=True))
        self.assertEqual(remote.worker.api.call_count, int(sent))
        row = store.get(remote.assignment)
        self.assertTrue(row["stop"])
        self.assertEqual(bool(row["reserved"]), sent)
        self.assertEqual(row["state"], "cleanup-required" if sent else "cancelled")
        self.assertIsNone(row["result"])
        with self.assertRaises(Refused):
            remote.create(remote.assignment)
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
        _, base, store, remote = self.assignment()

        def create(job, *, before_send):
            before_send()
            remote.worker.job, remote.worker.uid = job, UID
            return UID

        def ready():
            store.cancel(remote.worker.job)
            return UID

        remote.worker.create = create
        remote.worker.identity = ready
        remote.worker.remove = Mock(return_value=True)
        with self.assertRaises(Refused):
            qualify(store, base, remote, None, Approval(confirm=Mock(), consent=True))
        remote.worker.remove.assert_called_once_with(UID)
        row = store.get(remote.worker.job)
        self.assertFalse(row["reserved"])
        self.assertEqual(row["state"], "cancelled")

    def test_duplicate_restart_report_holds_reservation(self):
        _, base, store, remote = self.assignment()
        worker = remote.worker

        def create(job, *, before_send):
            before_send()
            worker.job, worker.uid = job, UID
            worker.expected = {}
            return UID

        worker.create = Mock(side_effect=create)
        worker.guard = Mock()
        worker.command = Mock()
        worker.api = Mock(
            return_value=b'{"status":{"containerStatuses":[{"restartCount":1,"restartCount":0}]}}'
        )
        confirm = Mock(return_value=True)
        with self.assertRaises(Refused):
            qualify(store, base, remote, None, Approval(confirm=confirm, consent=True))
        self.assertTrue(worker.observed.conflict)
        self.assertEqual(worker.api.call_count, 1)
        worker.command.assert_not_called()
        confirm.assert_not_called()
        row = store.get(worker.job)
        self.assertEqual(row["state"], "cleanup-required")
        self.assertTrue(row["reserved"])
        self.assertIsNone(row["result"])

    def test_one_profile_and_one_worker(self):
        _, base, store, remote = self.assignment()

        def create(job, *, before_send):
            before_send()
            remote.worker.uid = UID
            return UID

        remote.worker.create = Mock(side_effect=create)
        remote.worker.identity = Mock(return_value=UID)
        remote.worker.command = Mock(return_value=reply(AFTER))
        remote.worker.remove = Mock(return_value=True)
        with patch("qualify.run_turn", side_effect=run):
            result = qualify(
                store,
                base,
                remote,
                None,
                Approval(confirm=lambda *_: True, consent=True),
            )
        self.assertEqual(result["operator_checks"], dict.fromkeys(GUARDS, True))
        self.assertEqual(result["image"], remote.p["image"])
        remote.worker.create.assert_called_once()
        remote.worker.remove.assert_called_once_with(UID)
        remote.worker.command.assert_called_once_with("check")
        self.assertEqual(result["decisions"], ["CLOSED", "RELEASE"])
        self.assertEqual(result["events"][-2:], ["removed", "delivered"])


if __name__ == "__main__":
    unittest.main()
