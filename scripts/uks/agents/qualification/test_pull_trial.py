"""One worker with an isolated synthetic pull identity."""

import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from exercise import AFTER
from pull_admission import PULL_NAME, Admission
from pull_fixtures import PullCase
from pull_owner import synthetic_secret
from qualification_profile import DEFAULTS
from test_uks_profile import IMAGE, JOB, UID
from wire import Refused

from workspace import Workspace


class PullLifecycle(PullCase):
    def assert_held(self):
        journal = self.worker.journal
        before = dict(journal.read())
        self.assertEqual(before["phase"], "submitted")
        self.assertTrue(before["secret_uid"])
        self.assertEqual(before["secret_uid"], self.owner.uid())
        self.assertTrue(self.store.get(self.remote.assignment)["reserved"])
        with self.assertRaises(Refused):
            journal.release(self.owner, self.owner.uid())
        self.assertEqual(dict(journal.read()), before)
        self.assertEqual(before["secret_uid"], self.owner.uid())

    def test_failed_stop_keeps_both_identities(self):
        def fail():
            self.worker.journal.move("submitted", "submitted", pod=UID)
            raise Refused()

        self.worker._stop_and_wait = fail
        self.blocked()
        self.assert_held()
        self.assertEqual(self.worker.journal.read()["pod_uid"], UID)
        self.assertIsNotNone(self.pods.current())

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

    def test_lost_pod_response_preserves_recovery_evidence(self):
        create = self.pods.create

        def lost(body):
            create(body)
            raise TimeoutError()

        self.pods.create = lost
        self.blocked()
        self.assert_held()
        with self.assertRaises(Refused):
            self.restart()
        self.assertTrue(self.store.get(self.remote.assignment)["reserved"])
        self.assertEqual(self.pods.calls, ["create"])

    def refuse_receipt(self, change):
        create = self.pods.create

        def malformed(body):
            reply = json.loads(create(body))
            reply["spec"].update(change)
            return json.dumps(reply).encode()

        self.pods.create = malformed
        self.blocked()
        self.assertTrue(self.worker.observed.conflict)
        self.assertEqual(self.pods.calls, ["create"])
        self.assert_held()

    def test_injected_reference_after_creation(self):
        self.refuse_receipt({"imagePullSecrets": [{"name": "unexpected"}]})

    def test_numeric_false_in_create_reply_blocks_delivery(self):
        self.refuse_receipt({"automountServiceAccountToken": 0})

    def test_duplicate_default_in_create_reply_blocks_delivery(self):
        pair = DEFAULTS["tolerations"]
        self.refuse_receipt({"tolerations": [*pair, pair[0]]})

    def test_numeric_immutable_at_cleanup_blocks_delivery(self):
        delete = self.pods.delete

        def malformed(uid):
            receipt = delete(uid)
            self.owner._secret["immutable"] = 1
            return receipt

        self.pods.delete = malformed
        self.blocked()
        self.assertTrue(self.owner.uid())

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

    def test_disputed_pod_removal_preserves_secret(self):
        self.pods.delete = lambda _: b'{"kind":"Status","status":"Failure"}'
        self.blocked()
        self.assert_held()
        self.assertTrue(self.pods.current())


if __name__ == "__main__":
    unittest.main()
