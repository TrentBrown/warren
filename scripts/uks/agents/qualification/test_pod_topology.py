"""Pin Pod topology labels to the observed node through deletion."""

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
from qualification_profile import manifest
from test_status_contract import deleting, samples
from test_uks_lifecycle import terminal
from test_uks_profile import IMAGE, JOB, UID, pod
from wire import Refused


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
