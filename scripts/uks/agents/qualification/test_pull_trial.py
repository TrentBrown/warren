"""Synthetic Pod API with a real qualification ledger and disposable Git repository."""

import copy
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from exercise import AFTER
from ledger import Ledger
from pull_admission import PULL_NAME, Admission
from pull_recovery import recover
from pull_trial import PullTrial, SyntheticOwner, synthetic_secret
from qualify import Approval, fixture, qualify
from targets import Remote
from test_delivery import run
from test_qualification import reply
from test_uks_lifecycle import terminal
from test_uks_profile import IMAGE, JOB, POLICY, UID, pod
from wire import Refused, require

from workspace import Workspace


class Pods:
    def __init__(self):
        self.obj = None
        self.calls = []

    def network(self):
        return json.dumps({"items": [POLICY]}).encode()

    def create(self, body):
        require(self.obj is None)
        self.calls.append("create")
        self.obj = copy.deepcopy(body)
        self.obj["metadata"].update(uid=UID, generation=1)
        self.obj["status"] = {"phase": "Pending"}
        receipt = self.read()
        self.obj["status"] = pod()["status"]
        self.obj["spec"]["nodeName"] = "fixture"
        return receipt

    def current(self):
        return self.obj

    def read(self):
        return json.dumps(self.obj).encode() if self.obj is not None else b""

    def command(self, action, uid):
        require(uid == UID)
        self.calls.append(action)
        if action == "check":
            return reply(AFTER, uid=uid)
        require(action == "stop")
        self.obj["status"] = terminal()["status"]
        return [sys.executable, "-IB", "-c", "pass"]

    def delete(self, uid):
        require(self.obj["metadata"]["uid"] == uid)
        self.calls.append("delete")
        self.obj = None
        return json.dumps(
            {"kind": "Status", "status": "Success", "details": {"uid": uid}}
        ).encode()


class PullLifecycle(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        repo = root / "repo"
        self.base = fixture(repo)
        self.store = Ledger(root, "qualification", repo)
        self.addCleanup(self.store.db.close)
        self.owner = SyntheticOwner()
        self.pods = Pods()
        self.worker = PullTrial(
            IMAGE, self.owner, lambda: self.remote.active(), self.pods, self.store
        )
        with patch("targets.UKS", return_value=self.worker):
            self.remote = Remote(None)
        self.confirm = Mock(side_effect=self.after_cleanup)

    def after_cleanup(self, *_):
        self.assertIsNone(self.owner.uid())
        self.assertIsNone(self.pods.current())
        return True

    def exercise(self):
        with patch("qualify.run_turn", side_effect=run):
            return qualify(
                self.store,
                self.base,
                self.remote,
                None,
                Approval(confirm=self.confirm, consent=True),
            )

    def blocked(self):
        with self.assertRaises(Refused):
            self.exercise()
        self.confirm.assert_not_called()
        row = self.store.get(self.remote.assignment)
        self.assertEqual(row["state"], "cleanup-required")
        self.assertTrue(row["reserved"])
        self.assertIsNone(row["result"])
        self.assertFalse(Workspace(row).git("for-each-ref", "refs/heads/warren/"))
        with self.assertRaises(Refused):
            self.remote.create(self.remote.assignment)

    def test_checked_git_result_after_both_removals(self):
        result = self.exercise()
        self.assertEqual(result["events"][-2:], ["removed", "delivered"])
        self.assertEqual(result["decisions"], ["CLOSED", "RELEASE"])
        self.assertEqual(self.pods.calls, ["create", "check", "stop", "delete"])
        self.assertEqual(
            self.worker.expected["spec"]["imagePullSecrets"], [{"name": PULL_NAME}]
        )
        row = self.store.get(self.remote.assignment)
        self.assertFalse(row["reserved"])
        self.assertEqual(row["state"], "complete")
        self.assertEqual(
            Workspace(row).git("show", result["branch"] + ":index.html"), AFTER
        )
        value = synthetic_secret(self.remote.assignment)["data"][".dockerconfigjson"]
        for record in (result, self.worker.expected, list(self.store.db.iterdump())):
            self.assertNotIn(value, json.dumps(record))

    def restart(self, *, image=IMAGE):
        # Only the simulated API objects survive. Fresh connection, no trial
        # instance or original driver in the recovery path.
        job = self.remote.assignment
        self.store.db.close()
        self.store = Ledger(self.store.root, "qualification", Path(self.store.repo))
        self.addCleanup(self.store.db.close)
        recover(self.store, job, image, self.owner, self.pods)

    def assert_retired(self):
        row = self.store.get(self.remote.assignment)
        self.assertEqual(row["state"], "failed")
        self.assertFalse(row["reserved"])
        self.assertTrue(row["account_pending"])
        self.assertIsNone(self.owner.uid())
        self.assertIsNone(row["result"])
        self.assertFalse(Workspace(row).git("for-each-ref", "refs/heads/warren/"))
        self.confirm.assert_not_called()
        with self.assertRaises(Refused):
            self.restart()

    def test_reopen_before_pod_send(self):
        with (
            patch.object(self.worker, "check_owner", side_effect=Refused()),
            patch.object(self.worker, "release", side_effect=Refused()),
        ):
            self.blocked()
        self.assertTrue(self.owner.uid())
        self.assertFalse(self.pods.calls)
        self.restart()
        self.assert_retired()

    def test_reopen_after_verified_removal(self):
        with patch.object(self.worker, "release", side_effect=Refused()):
            self.blocked()
        self.assertTrue(self.owner.uid())
        self.assertIsNone(self.pods.current())
        calls = self.pods.calls.copy()
        self.restart()
        self.assertEqual(calls, self.pods.calls)
        self.assert_retired()

    def test_reopen_after_secret_cleanup(self):
        release = self.worker.release

        def interrupted():
            release()
            raise Refused()

        self.worker.release = interrupted
        self.blocked()
        self.assertIsNone(self.owner.uid())
        with patch.object(self.owner, "delete", side_effect=AssertionError()):
            self.restart()
        self.assert_retired()

    def test_changed_identity_does_not_authorize_recovery(self):
        with patch.object(self.worker, "release", side_effect=Refused()):
            self.blocked()
        with self.assertRaises(Refused):
            self.restart(image=IMAGE[:-1] + "b")
        self.owner._secret["metadata"]["uid"] = UID
        with self.assertRaises(Refused):
            self.restart()
        self.assertEqual(self.owner.uid(), UID)
        self.assertTrue(self.store.get(self.remote.assignment)["reserved"])

    def test_reopen_with_disputed_pod(self):
        self.pods.delete = lambda _: b'{"kind":"Status","status":"Failure"}'
        self.blocked()
        self.pods.obj = None
        with self.assertRaises(Refused):
            self.restart()
        self.assertTrue(self.store.get(self.remote.assignment)["reserved"])

    def test_existing_slot_is_never_adopted(self):
        other = self.owner.create(Admission(JOB, IMAGE))
        self.blocked()
        self.assertEqual(self.owner.uid(), other)
        self.assertFalse(self.pods.calls)

    def test_cancel_after_secret_before_pod(self):
        create = self.owner.create

        def cancel(policy):
            uid = create(policy)
            self.store.cancel(policy.job)
            return uid

        self.owner.create = cancel
        self.blocked()
        self.assertIsNone(self.owner.uid())
        self.assertFalse(self.pods.calls)

    def test_lost_secret_response_cannot_delete_by_name(self):
        create = self.owner.create

        def lost(policy):
            create(policy)
            raise TimeoutError()

        self.owner.create = lost
        self.blocked()
        with self.assertRaises(Refused):
            self.restart()
        self.assertTrue(self.store.get(self.remote.assignment)["reserved"])
        self.assertTrue(self.owner.uid())
        self.assertFalse(self.pods.calls)

    def test_lost_pod_response_retires_only_known_secret(self):
        create = self.pods.create

        def lost(body):
            create(body)
            raise TimeoutError()

        self.pods.create = lost
        self.blocked()
        with self.assertRaises(Refused):
            self.restart()
        self.assertTrue(self.store.get(self.remote.assignment)["reserved"])
        self.assertIsNone(self.owner.uid())
        self.assertEqual(self.pods.calls, ["create"])

    def test_injected_reference_after_creation(self):
        create = self.pods.create

        def inject(body):
            create(body)
            self.pods.obj["spec"]["imagePullSecrets"] = [{"name": "unexpected"}]
            return self.pods.read()

        self.pods.create = inject
        self.blocked()
        self.assertEqual(self.pods.calls, ["create"])
        self.assertIsNone(self.owner.uid())

    def test_replaced_secret_survives_teardown(self):
        delete = self.pods.delete

        def replace(uid):
            receipt = delete(uid)
            self.owner._secret["metadata"]["uid"] = UID
            return receipt

        self.pods.delete = replace
        self.blocked()
        self.assertEqual(self.owner.uid(), UID)

    def test_unexpected_payload_blocks_submission_and_adoption(self):
        create = self.owner.create

        def corrupt(policy):
            uid = create(policy)
            self.owner._secret["data"][".dockerconfigjson"] = "e30="
            return uid

        self.owner.create = corrupt
        self.blocked()
        self.assertFalse(self.pods.calls)
        self.assertTrue(self.owner.uid())

    def test_lost_secret_deletion_receipt_blocks_delivery(self):
        delete = self.owner.delete

        def lost(policy, uid):
            delete(policy, uid)
            raise TimeoutError()

        self.owner.delete = lost
        self.blocked()
        with self.assertRaises(Refused):
            self.restart()
        self.assertTrue(self.store.get(self.remote.assignment)["reserved"])
        self.assertIsNone(self.owner.uid())
        self.assertIsNone(self.pods.current())

    def test_malformed_secret_identity_is_not_absence(self):
        def malformed(_, uid):
            self.owner._secret["metadata"]["uid"] = None
            return uid

        self.owner.delete = malformed
        self.blocked()
        self.assertIsNotNone(self.owner._secret)
        self.assertIsNone(self.pods.current())

    def test_secret_still_present_after_delete_receipt(self):
        self.owner.delete = lambda _, uid: uid
        self.blocked()
        self.assertTrue(self.owner.uid())
        self.assertIsNone(self.pods.current())

    def test_disputed_pod_removal_still_cleans_up_secret(self):
        self.pods.delete = lambda _: b'{"kind":"Status","status":"Failure"}'
        self.blocked()
        self.assertIsNone(self.owner.uid())
        self.assertTrue(self.pods.current())


if __name__ == "__main__":
    unittest.main()
