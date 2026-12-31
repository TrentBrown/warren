"""A proved startup exit permits cleanup without starting or delivering work."""

import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from codex_controller import PROFILE, request
from delayed_exit_cases import Startup
from pull_fixtures import PullCase
from test_startup_readiness import Ordinary
from test_uks_lifecycle import terminal
from test_uks_profile import UID, pod
from wire import Refused

from workspace import Workspace

LIMITS = {"total": 1, "codex": 1}


class PullExit(Startup, PullCase):
    def setUp(self):
        super().setUp()
        self.turn = self.enterContext(patch("pull_fixtures.run"))
        self.sleep = self.enterContext(patch("uks.time")).sleep
        self.original_delete = self.pods.delete
        self.delete = self.enterContext(
            patch.object(self.pods, "delete", wraps=self.pods.delete)
        )
        self.reads = 0

    def script(self, *steps):
        sequence = iter(steps)
        read = self.pods.read

        def scripted():
            raw = read()
            if not raw or json.loads(raw)["status"]["phase"] == "Pending":
                return raw
            self.reads += 1
            record = json.loads(raw)
            step = next(sequence, None)
            if step in ("failure", "success"):
                status = terminal(int(step == "failure"))["status"]
                if step == "failure":
                    status["containerStatuses"][0]["state"]["terminated"]["reason"] = (
                        "Error"
                    )
                self.pods.obj["status"] = record["status"] = status
            elif step == "pending":
                record["status"]["conditions"] = [{"type": "Ready", "status": "False"}]
            elif step == "running":
                record["status"] = pod()["status"]
            elif step == "replacement":
                record["metadata"]["uid"] = "00000000-0000-0000-0000-000000000002"
            elif step == "missing":
                return b""
            elif step == "unbound":
                record["spec"].pop("nodeName")
            elif step == "changed":
                record["status"]["containerStatuses"][0]["containerID"] = (
                    "containerd://other"
                )
            return json.dumps(record).encode()

        self.pods.read = scripted

    def no_work(self):
        self.turn.assert_not_called()
        self.confirm.assert_not_called()
        if not self.store.get(self.remote.assignment)["reserved"]:
            self.assertIsNone(self.owner.uid())
        row = self.store.get(self.remote.assignment)
        self.assertIsNone(row["result"])
        self.assertFalse(Workspace(row).git("for-each-ref", "refs/heads/warren/"))
        return row

    def released(self, *steps):
        self.script(*steps)
        with self.assertRaises(Refused):
            self.exercise()
        row = self.no_work()
        self.assertEqual(row["state"], "failed")
        self.assertFalse(row["reserved"])
        self.assertGreater(self.reads, len(steps))
        self.delete.assert_called_once_with(UID)
        self.assertEqual(self.pods.calls, ["create", "delete"])
        self.assertIsNone(self.pods.current())
        if hasattr(self.worker, "journal"):
            self.assertEqual(self.worker.journal.read()["phase"], "closed")
        other = request(self.store, "next-attempt", self.base)
        self.store.reserve(other, LIMITS, PROFILE)
        self.assertTrue(self.store.get(other)["reserved"])

    def held(self, *steps, deleted=False):
        self.script(*steps)
        self.blocked()
        row = self.no_work()
        self.assertTrue(row["reserved"])
        self.assertGreaterEqual(self.reads, len(steps))
        self.assertEqual(
            self.pods.calls, ["create", "delete"] if deleted else ["create"]
        )

        self.assert_submission_held()
        other = request(self.store, "next-attempt", self.base)
        with self.assertRaisesRegex(Refused, "Capacity unavailable"):
            self.store.reserve(other, LIMITS, PROFILE)

    def test_failed_first_read(self):
        self.released("failure")

    def test_succeeded_first_read(self):
        remove = self.worker.remove
        results = []

        def record(uid):
            results.append(remove(uid))
            return results[-1]

        with patch.object(self.worker, "remove", record):
            self.released("success")
        self.assertEqual(results, [False])  # No clean task result before admission.

    def test_failed_while_unready(self):
        self.released("pending", "failure")
        self.sleep.assert_called_once_with(1)

    def test_succeeded_while_unready(self):
        self.released("pending", "pending", "success")

    def test_exit_after_ready_read(self):
        self.released("running", "failure")

    def test_replacement_at_recheck(self):
        self.held("failure", "replacement")

    def test_changed_executor(self):
        self.held("pending", "failure", "changed")

    def test_changed_exit(self):
        self.held("failure", "success")

    def test_running_again(self):
        self.held("success", "running")

    def test_missing_before_delete(self):
        self.held("failure", "missing")

    def test_unbound_exit(self):
        self.held("failure", "unbound")

    def test_receipt_conflict(self):
        def refused(uid):
            self.original_delete(uid)
            return b'{"kind":"Status","status":"Failure"}'

        self.delete.side_effect = refused
        self.held("failure", deleted=True)

    def test_replacement_after_delete(self):
        self.delete.side_effect = self.replaced
        self.held("failure", deleted=True)

    def replaced(self, uid):
        record = self.pods.current()
        receipt = self.original_delete(uid)
        record["metadata"]["uid"] = "00000000-0000-0000-0000-000000000002"
        self.pods.obj = record
        return receipt

    def test_unverified_creation(self):
        def skipped():
            self.assertEqual(self.worker.state(), "failed")
            raise Refused("Creation unchecked")

        with patch.object(self.worker, "identity", skipped):
            self.held("failure")


class OrdinaryExit(PullExit):
    def setUp(self):
        super().setUp()
        self.remote.worker = self.worker = Ordinary(self.pods)


if __name__ == "__main__":
    unittest.main()
