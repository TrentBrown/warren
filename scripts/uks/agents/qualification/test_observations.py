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
        self.k.confirm_absent = Mock(return_value=None)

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
        self.feed(pod(), pod(), bad, terminal())
        with (
            patch.object(self.k, "_command_args"),
            patch("uks.sp.run"),
            self.assertRaises(Refused),
        ):
            self.k.remove(UID)
        self.assertTrue(self.k.observed.conflict)

    def delayed(self):
        pending = pod()
        pending["status"]["conditions"] = [{"type": "Ready", "status": "Unknown"}]
        return pending

    @patch("uks.time.sleep")
    @patch("uks.sp.run")
    def test_stop_once_after_recovery(self, run, sleep):
        self.k.args = Mock(return_value=["stop"])
        # Two unready reads, recovery, identity recheck, then delayed exit.
        self.feed(
            self.delayed(), self.delayed(), pod(), pod(), pod(), terminal(), terminal()
        )
        self.k.api.side_effect = [*self.k.api.side_effect, b""]
        self.assertTrue(self.k.remove(UID))
        self.k.guard.assert_called_once()
        self.assertEqual(self.k.args.call_args.args[-2:], ("stop", UID))
        run.assert_called_once()
        self.assertEqual(run.call_args.args, (["stop"],))

    @patch("uks.time.sleep")
    @patch("uks.sp.run")
    def test_recovery_rechecks_identity_before_stop(self, run, sleep):
        changed = pod()
        changed["spec"]["nodeName"] = "other"
        self.feed(self.delayed(), pod(), changed)
        with self.assertRaises(Refused):
            self.k.remove(UID)
        self.k.guard.assert_called_once()
        run.assert_not_called()
        self.assertTrue(self.k.observed.conflict)

    @patch("uks.time.sleep")
    @patch("uks.sp.run")
    def test_terminal_while_waiting_needs_no_stop(self, run, sleep):
        self.feed(self.delayed(), terminal(), terminal())
        self.k.api.side_effect = [*self.k.api.side_effect, b""]
        self.assertTrue(self.k.remove(UID))
        run.assert_not_called()

    @patch("uks.time.sleep")
    def test_bad_date_after_valid_status(self, sleep):
        sample = terminal()
        sample["metadata"].update(
            generation=2,
            deletionTimestamp="2026-02-30T10:00:00Z",
            deletionGracePeriodSeconds=0,
        )
        self.feed(
            terminal(), terminal(), {"kind": "Status", "status": "Success"}, sample
        )
        self.k.api.side_effect = [*self.k.api.side_effect, b""]
        with self.assertRaises(Refused):
            self.k.remove(UID)
        self.assertTrue(self.k.observed.conflict)
        self.assertEqual(self.k.api.call_count, 4)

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
