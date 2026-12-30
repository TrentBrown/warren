"""Pod observations must stay consistent across the entire lifecycle."""

import sys
import unittest
from pathlib import Path

sys.path[:0] = [
    str(Path(__file__).resolve().parent),
    str(Path(__file__).resolve().parents[1]),
]
from observations import Observations
from qualification_profile import manifest
from test_uks_lifecycle import terminal
from test_uks_profile import IMAGE, JOB, UID, pod
from wire import Refused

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


if __name__ == "__main__":
    unittest.main()
