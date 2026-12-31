"""One invalid Pod observation must block delivery even if all later reads are clean."""

import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path[:0] = [
    str(Path(__file__).resolve().parent),
    str(Path(__file__).resolve().parents[1]),
]
from exercise import AFTER
from ledger import Ledger
from observations import Observations
from qualification_profile import manifest
from qualify import Approval, fixture, qualify
from test_delivery import run
from test_qualification import reply
from test_status_contract import EXTRA, deleting
from test_teardown import INVALID_DATE, receipt
from test_uks_lifecycle import terminal
from test_uks_profile import IMAGE, UID, pod
from test_worker import wrap_worker
from uks import UKS
from wire import Refused

from workspace import Workspace


class ScriptedWorker(UKS):
    """Use the actual UKS teardown with exactly one conflicting API response."""

    def __init__(self, fault, reply_pod):
        self.reply_pod = reply_pod
        self.fault = fault
        self.observed = Observations()
        self.uid = UID
        self.admission = None
        self.guard = Mock()
        self.api = Mock()
        self.stops = 0
        self.confirm_absent = Mock(return_value=None)

    def create(self, job, *, before_send):
        before_send()
        self.job = job
        self.expected = manifest(job, IMAGE)
        return UID

    def sample(self, record):
        record["metadata"].update(self.expected["metadata"])
        return json.dumps(record).encode()

    def identity(self):
        return UID

    def _command_args(self, action, uid):
        assert uid == UID
        if action == "check":
            return reply(AFTER)
        assert action == "stop"
        self.stops += 1
        return [sys.executable, "-IB", "-c", "pass"]

    def remove(self, uid):
        first = pod()
        last = deleting()
        if self.fault == "eviction":
            first["status"]["reason"] = "Evicted"
        elif self.fault in EXTRA:
            last["status"][self.fault] = [{"name": "extra", "state": {"running": {}}}]
        elif self.fault == "final-generation":
            last["status"]["observedGeneration"] = 3
        if self.fault == "terminal-conflict" or isinstance(self.fault, dict):
            report = terminal()
            if isinstance(self.fault, dict):
                report["status"].update(self.fault)
            else:
                report["code"] = 409
            self.api.side_effect = [
                self.sample(first),
                self.sample(first),
                self.sample(report),
                b'{"kind":"Status","status":"Success"}',
                b"",
            ]
            return super().remove(uid)
        if self.reply_pod is not None or isinstance(self.fault, bytes):
            # The next GET would prove absence. A contradictory receipt
            # must stop publication before we can consume that clean read.
            self.api.side_effect = [
                self.sample(first),
                self.sample(first),
                self.sample(terminal()),
                self.sample(self.reply_pod)
                if self.reply_pod is not None
                else self.fault,
                b"",
            ]
            return super().remove(uid)
        records = (first, first, terminal(), deleting(), last)
        self.api.side_effect = [*(self.sample(record) for record in records), b""]
        return super().remove(uid)


class Publication(unittest.TestCase):
    def exercise(self, fault, reply_pod=None):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            repo = root / "repo"
            base = fixture(repo)
            store = Ledger(root, "qualification", repo)
            self.addCleanup(store.db.close)
            worker = ScriptedWorker(fault, reply_pod)
            target = wrap_worker(worker)
            confirm = Mock(return_value=True)
            approval = Approval(confirm=confirm, consent=True)
            with patch("qualify.run_turn", side_effect=run), patch("uks.time.sleep"):
                if fault:
                    with self.assertRaises(Refused):
                        qualify(store, base, target, None, approval)
                    confirm.assert_not_called()
                else:
                    result = qualify(store, base, target, None, approval)
                    self.assertEqual(result["decisions"], ["CLOSED", "RELEASE"])
            row = store.db.execute("SELECT * FROM sessions").fetchone()
            self.assertEqual(worker.stops, 0 if fault == "eviction" else 1)
            verbs = [call.args[0] for call in worker.api.call_args_list]
            if fault == "terminal-conflict" or isinstance(fault, dict):
                self.assertEqual(verbs, ["get", "get", "get"])
            elif reply_pod is not None or isinstance(fault, bytes):
                expected = ["get", "get", "get", "delete"]
                if not fault:
                    expected.append("get")
                self.assertEqual(verbs, expected)
            elif fault == "final-generation":
                self.assertEqual(verbs, ["get", "get", "get", "delete", "get"])
            self.assertEqual(worker.observed.conflict, bool(fault))
            self.assertEqual(row["state"], "cleanup-required" if fault else "complete")
            self.assertEqual(bool(row["reserved"]), bool(fault))
            self.assertEqual(bool(row["result"]), not fault)
            self.assertEqual(
                bool(Workspace(row).git("for-each-ref", "refs/heads/warren/")),
                not fault,
            )

    def test_pod_receipt_before_clean_absence(self):
        self.exercise(None, receipt(deleting()))
        self.exercise("readiness", receipt(deleting(), ready="True"))
        self.exercise("timestamp", receipt(deleting(), stamp=INVALID_DATE))

    def test_clean_control(self):
        self.exercise(None)

    def test_terminal_conflict_blocks_delivery_before_delete(self):
        for fault in (
            "terminal-conflict",
            {"observedGeneration": 2},
            {"conditions": [{"type": "ContainersReady", "status": "True"}]},
        ):
            with self.subTest(fault=fault):
                self.exercise(fault)

    def test_ambiguous_success_never_releases_or_delivers(self):
        for field in (
            b'"code":409',
            b'"reason":"Forbidden"',
            b'"details":{"uid":"other","uid":"' + UID.encode() + b'"}',
        ):
            with self.subTest(field=field):
                self.exercise(b'{"kind":"Status","status":"Success",' + field + b"}")

    def test_conflicting_removal(self):
        for fault in (*EXTRA, "eviction", "final-generation"):
            with self.subTest(fault=fault):
                self.exercise(fault)


if __name__ == "__main__":
    unittest.main()
