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
from test_uks_lifecycle import terminal
from test_uks_profile import IMAGE, JOB, UID, pod
from test_worker import wrap_worker
from uks import UKS
from wire import Refused

from workspace import Workspace

EXTRA = ("initContainerStatuses", "ephemeralContainerStatuses")
DISRUPTION = {
    "type": "DisruptionTarget",
    "status": "True",
    "reason": "EvictionByEvictionAPI",
}


def deleting():
    record = terminal()
    record["metadata"].update(
        generation=2,
        deletionTimestamp="2026-12-29T00:00:00Z",
        deletionGracePeriodSeconds=0,
    )
    return record


def samples():
    pending = pod()
    pending["status"] = {"phase": "Pending"}
    return (pending, pod(), terminal(), terminal(1), deleting())


class Contract(unittest.TestCase):
    def assert_conflict(self, record, change):
        record = record | {"status": record["status"] | change}
        deleting = "deletionTimestamp" in record["metadata"]
        observed = Observations()
        expected = manifest(JOB, IMAGE)
        with self.assertRaises(Refused):
            observed.observe(record, expected, UID, deleting=deleting)
        self.assertTrue(observed.conflict)
        with self.assertRaises(Refused):
            observed.observe(terminal(), expected, UID)

    def test_unexpected_containers_in_every_phase(self):
        for record in samples():
            for field in EXTRA:
                for state in ("waiting", "running", "terminated"):
                    entry = {"name": "extra", "state": {state: {}}}
                    with self.subTest(
                        phase=record["status"]["phase"], field=field, state=state
                    ):
                        self.assert_conflict(record, {field: [entry]})

    def test_nonterminal_failures(self):
        for record in samples()[:2]:
            for reason in ("Evicted", "NodeLost", "DeadlineExceeded", "UnknownFailure"):
                with self.subTest(phase=record["status"]["phase"], reason=reason):
                    self.assert_conflict(record, {"reason": reason})
            self.assert_conflict(record, {"conditions": [DISRUPTION]})
            self.assert_conflict(record, {"conditions": {}})

    def test_phase_cannot_go_back_to_pending(self):
        observed = Observations()
        expected = manifest(JOB, IMAGE)
        observed.observe(pod(), expected, UID)
        bad = pod()
        bad["status"]["phase"] = "Pending"
        bad["status"]["containerStatuses"][0]["ready"] = False
        with self.assertRaises(Refused):
            observed.observe(bad, expected, UID)
        with self.assertRaises(Refused):
            observed.observe(terminal(), expected, UID)

    def test_ordinary_status_is_accepted(self):
        normal = {
            "initContainerStatuses": [],
            "ephemeralContainerStatuses": [],
            "conditions": [
                {"type": "Ready", "status": "False", "reason": "ContainersNotReady"}
            ],
        }
        pending = pod()
        pending["status"] = {"phase": "Pending", **normal}
        observed = Observations()
        expected = manifest(JOB, IMAGE)
        self.assertEqual(observed.observe(pending, expected, UID), "pending")
        self.assertEqual(observed.observe(pod(), expected, UID), "ready")
        self.assertEqual(observed.observe(terminal(), expected, UID), "succeeded")


class ScriptedWorker(UKS):
    """Use the actual UKS teardown with exactly one conflicting API response."""

    def __init__(self, fault):
        self.fault = fault
        self.observed = Observations()
        self.uid = UID
        self.admission = None
        self.guard = Mock()
        self.api = Mock()
        self.stops = 0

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

    def command(self, action):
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
        if isinstance(self.fault, bytes):
            # The next GET would prove absence. A contradictory receipt
            # must stop publication before we can consume that clean read.
            self.api.side_effect = [
                self.sample(first),
                self.sample(terminal()),
                self.fault,
                b"",
            ]
            return super().remove(uid)
        records = (first, terminal(), deleting(), last)
        self.api.side_effect = [*(self.sample(record) for record in records), b""]
        return super().remove(uid)


class Publication(unittest.TestCase):
    def exercise(self, fault):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            repo = root / "repo"
            base = fixture(repo)
            store = Ledger(root, "qualification", repo)
            self.addCleanup(store.db.close)
            worker = ScriptedWorker(fault)
            target = wrap_worker(worker)
            confirm = Mock(return_value=True)
            approval = Approval(confirm=confirm, consent=True)
            with patch("qualify.run_turn", side_effect=run), patch("uks.time.sleep"):
                if fault:
                    with self.assertRaises(Refused):
                        qualify(store, base, target, None, approval)
                    confirm.assert_not_called()
                else:
                    qualify(store, base, target, None, approval)
            row = store.db.execute("SELECT * FROM sessions").fetchone()
            self.assertEqual(worker.stops, 0 if fault == "eviction" else 1)
            self.assertEqual(worker.observed.conflict, bool(fault))
            self.assertEqual(row["state"], "cleanup-required" if fault else "complete")
            self.assertEqual(bool(row["reserved"]), bool(fault))
            self.assertEqual(bool(row["result"]), not fault)
            self.assertEqual(
                bool(Workspace(row).git("for-each-ref", "refs/heads/warren/")),
                not fault,
            )

    def test_clean_control(self):
        self.exercise(None)

    def test_ambiguous_success_never_releases_or_delivers(self):
        for field in (
            b'"code":409',
            b'"reason":"Forbidden"',
            b'"details":{"uid":"other","uid":"' + UID.encode() + b'"}',
        ):
            with self.subTest(field=field):
                self.exercise(b'{"kind":"Status","status":"Success",' + field + b"}")

    def test_conflicting_removal(self):
        for fault in (*EXTRA, "eviction"):
            with self.subTest(fault=fault):
                self.exercise(fault)


if __name__ == "__main__":
    unittest.main()
