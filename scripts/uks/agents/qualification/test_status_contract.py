"""Pod observations must stay consistent across the entire lifecycle."""

import json
import sys
import unittest
from pathlib import Path
from typing import ClassVar
from unittest.mock import patch

sys.path[:0] = [
    str(Path(__file__).resolve().parent),
    str(Path(__file__).resolve().parents[1]),
]
from observations import Observations
from pull_fixtures import PullCase
from qualification_profile import manifest
from test_startup_readiness import Ordinary
from test_uks_lifecycle import terminal
from test_uks_profile import IMAGE, JOB, UID, pod
from wire import Refused

EXTRA = ("initContainerStatuses", "ephemeralContainerStatuses")
DISRUPTION = {
    "type": "DisruptionTarget",
    "status": "True",
    "reason": "EvictionByEvictionAPI",
}


def deleting(record=None):
    if record is None:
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

    def test_delayed_terminal_phase(self):
        expected = manifest(JOB, IMAGE)
        final = terminal()
        entry = final["status"]["containerStatuses"][0]
        entry.update(image=IMAGE, imageID=IMAGE)
        exiting = final | {"status": final["status"] | {"phase": "Running"}}
        seen = Observations()
        self.assertEqual(seen.observe(exiting, expected, UID), "exiting")
        self.assertIsNone(seen.terminal)
        self.assertFalse(seen.verified_exit)
        self.assertEqual(seen.observe(final, expected, UID), "succeeded")
        for changed in (pod(), terminal(1)):
            changed["status"]["containerStatuses"][0].update(image=IMAGE, imageID=IMAGE)
            seen = Observations()
            seen.observe(exiting, expected, UID)
            with self.assertRaises(Refused):
                seen.observe(changed, expected, UID)
        for bad in (
            {"ready": True},
            {"started": True},
            {"restartCount": 1},
            {"containerID": ""},
        ):
            self.assert_conflict(exiting, {"containerStatuses": [entry | bad]})

    def test_unexpected_containers_in_every_phase(self):
        for record in samples():
            for field in EXTRA:
                for state in ("waiting", "running", "terminated"):
                    entry = {"name": "extra", "state": {state: {}}}
                    with self.subTest(
                        phase=record["status"]["phase"], field=field, state=state
                    ):
                        self.assert_conflict(record, {field: [entry]})

    def test_restart_history_must_be_an_empty_object_if_present(self):
        for record in samples()[1:]:
            entry = record["status"]["containerStatuses"][0]
            for value in ([], "", 0, False, None, {"terminated": {"exitCode": 0}}):
                with self.subTest(phase=record["status"]["phase"], lastState=value):
                    changed = entry | {"lastState": value}
                    self.assert_conflict(record, {"containerStatuses": [changed]})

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


class PullRestartHistory(PullCase):
    def terminating_read(self, **fields):
        # One terminating GET after DELETE, followed by exact absence.
        delete = self.pods.delete

        def remove(uid):
            record = self.pods.current()
            reply = delete(uid)
            deleting(record)
            entry = record["status"]["containerStatuses"][0]
            entry.pop("lastState", None)
            entry.update(fields)
            self.after_delete = self.enterContext(
                patch.object(
                    self.pods, "read", side_effect=[json.dumps(record).encode(), b""]
                )
            )
            return reply

        self.pods.delete = remove
        self.enterContext(patch("uks.time.sleep"))

    def delivered(self, **fields):
        self.terminating_read(**fields)
        result = self.exercise()
        self.assertEqual(result["decisions"], ["CLOSED", "RELEASE"])
        self.assertEqual(self.after_delete.call_count, 2)
        self.assertFalse(self.store.get(self.remote.assignment)["reserved"])
        self.assertIsNone(self.owner.uid())

    def test_omitted_history(self):
        self.delivered()

    def test_empty_history(self):
        self.delivered(lastState={})

    def test_malformed_history_blocks_delivery_before_absence(self):
        self.terminating_read(lastState=[])
        self.blocked()
        self.assertEqual(self.after_delete.call_count, 1)
        self.assertTrue(self.worker.observed.conflict)
        self.assert_submission_held()


class OrdinaryRestartHistory(PullRestartHistory):
    def setUp(self):
        super().setUp()
        self.remote.worker = self.worker = Ordinary(self.pods)


class TopologyContract(unittest.TestCase):
    topology: ClassVar[dict[str, str]] = {
        "topology.kubernetes.io/zone": "alpha-1",
        "topology.kubernetes.io/region": "alpha",
    }

    def test_known_node_labels_through_removal(self):
        expected = manifest(JOB, IMAGE)
        stream = Observations()
        with patch("pod_response.NODE_TOPOLOGY", {"node1": self.topology}):
            for item, state in [(pod(), "ready"), (terminal(), "succeeded")]:
                item["metadata"]["labels"].update(self.topology)
                self.assertEqual(stream.observe(item, expected, UID), state)
            final = deleting()
            final["metadata"]["labels"].update(self.topology)
            stream.deleted(final, expected, UID, "succeeded", receipt=True)
            self.assertFalse(stream.conflict)

    def test_labels_cannot_be_claimed_before_binding(self):
        expected = manifest(JOB, IMAGE)
        item = samples()[0]
        item["metadata"]["labels"].update(self.topology)
        item["spec"].pop("nodeName")
        with patch("pod_response.NODE_TOPOLOGY", {"node1": self.topology}):
            with self.assertRaises(Refused):
                Observations().created(item, expected, UID)
            with self.assertRaises(Refused):
                Observations().observe(item, expected, UID)

    def test_label_provenance(self):
        expected = manifest(JOB, IMAGE)
        for name, labels in [
            ("elsewhere", self.topology),
            ("node1", {"topology.kubernetes.io/region": "alpha"}),
            ("node1", self.topology | {"topology.kubernetes.io/zone": "foreign"}),
            ("node1", self.topology | {"unexpected": "label"}),
            ("node1", self.topology | {"warren.io/qualification": "other"}),
        ]:
            item = pod()
            item["spec"]["nodeName"] = name
            item["metadata"]["labels"].update(labels)
            with (
                self.subTest(name=name, labels=labels),
                patch("pod_response.NODE_TOPOLOGY", {"node1": self.topology}),
                self.assertRaises(Refused),
            ):
                Observations().observe(item, expected, UID)
        item = pod()
        item["metadata"]["labels"].update(self.topology)
        with self.assertRaises(Refused):
            Observations().observe(item, expected, UID)

    def test_preflight_requires_exact_pins(self):
        from pod_response import verify_node_topology

        with patch("pod_response.NODE_TOPOLOGY", {"node1": self.topology}):
            verify_node_topology(
                {
                    "metadata": {
                        "name": "node1",
                        "labels": self.topology | {"additional": "ok"},
                    }
                }
            )
            for node, labels in [
                ("node2", self.topology),
                ("node1", {}),
                ("node1", self.topology | {"topology.kubernetes.io/region": "changed"}),
            ]:
                with self.assertRaises(Refused):
                    verify_node_topology({"metadata": {"name": node, "labels": labels}})


if __name__ == "__main__":
    unittest.main()
