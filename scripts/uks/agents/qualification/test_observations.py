"""Conflicting observations cannot be forgotten by later cleanup calls."""

import json
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path[:0] = [
    str(Path(__file__).resolve().parent),
    str(Path(__file__).resolve().parents[1]),
]
from observations import Observations
from qualification_profile import manifest
from test_uks_lifecycle import terminal
from test_uks_profile import IMAGE, JOB, UID, pod
from uks import UKS
from wire import Refused


class Continuity(unittest.TestCase):
    def setUp(self):
        self.k = UKS.__new__(UKS)
        self.k.job = JOB
        self.k.uid = UID
        self.k.admission = None
        self.k.observed = Observations()
        self.k.expected = manifest(JOB, IMAGE)
        self.k.guard = Mock()
        self.k.api = Mock()

    def feed(self, *records):
        self.k.api.side_effect = [json.dumps(record).encode() for record in records]

    def test_failed_identity_persists(self):
        self.feed(terminal(1), pod(), terminal())
        with self.assertRaises(Refused):
            self.k.identity()
        with patch("uks.sp.run") as run, self.assertRaises(Refused):
            self.k.remove(UID)
        run.assert_not_called()

    def test_pending_termination(self):
        bad = terminal(1)
        bad["status"]["phase"] = "Pending"
        self.feed(pod(), bad, terminal())
        with (
            patch.object(self.k, "command"),
            patch("uks.sp.run"),
            self.assertRaises(Refused),
        ):
            self.k.remove(UID)
        self.assertTrue(self.k.observed.conflict)

    def test_node_pinned(self):
        for changed in ("other", None):
            self.setUp()
            bad = pod()
            bad["spec"]["nodeName"] = changed
            self.feed(pod(), bad, pod())
            self.assertEqual(self.k.identity(), UID)
            with self.assertRaises(Refused):
                self.k.command("check")
            with self.assertRaises(Refused):
                self.k.remove(UID)

    def test_deletion_generation(self):
        deleting = terminal()
        deleting["metadata"].update(
            generation=2,
            deletionTimestamp="2026-12-29T03:00:00Z",
            deletionGracePeriodSeconds=0,
        )
        self.feed(terminal(), terminal(), deleting, deleting)
        self.k.api.side_effect = [*self.k.api.side_effect, b""]
        with patch("uks.time.sleep"):
            self.assertTrue(self.k.remove(UID))

    def test_executor_drift_before_exec(self):
        other = pod()
        other["status"]["containerStatuses"][0]["containerID"] = (
            "containerd://different"
        )
        self.feed(pod(), other)
        self.k.identity()
        with self.assertRaises(Refused):
            self.k.command("serve")

    def test_executor_drift_during_removal(self):
        for change in ("different", "missing", "inconsistent", "reason"):
            self.setUp()
            altered = terminal()
            entry = altered["status"]["containerStatuses"][0]
            exit_info = entry["state"]["terminated"]
            if change == "different":
                entry["containerID"] = exit_info["containerID"] = (
                    "containerd://different"
                )
            elif change == "missing":
                del entry["containerID"]
            elif change == "inconsistent":
                exit_info["containerID"] = "containerd://different"
            else:
                exit_info["reason"] = "OOMKilled"
            self.feed(terminal(), terminal(), terminal(), altered)
            with self.assertRaises(Refused):
                self.k.remove(UID)

    def test_oom_overrides_success(self):
        bad = terminal()
        bad["status"]["containerStatuses"][0]["state"]["terminated"]["reason"] = (
            "OOMKilled"
        )
        self.feed(bad, bad, bad)
        self.k.api.side_effect = [*self.k.api.side_effect, b""]
        self.assertFalse(self.k.remove(UID))

    def test_deletion_node_changed(self):
        bad = terminal()
        bad["spec"]["nodeName"] = "other"
        self.feed(terminal(), terminal(), bad)
        with self.assertRaises(Refused):
            self.k.remove(UID)


if __name__ == "__main__":
    unittest.main()
