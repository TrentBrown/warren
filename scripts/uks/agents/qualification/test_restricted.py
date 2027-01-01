"""Local adapter with scripted terminal Pod and actual disposable Git delivery."""

import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

here = Path(__file__).resolve().parent
sys.path[:0] = [str(here), str(here.parent)]
from exercise import AFTER
from owner_fixture import FixtureOwner, not_found
from owner_transport import Owner
from pull_admission import PULL_NAME, Admission
from delayed_exit_cases import Shutdown
from pull_fixtures import PullCase
from pull_owner import synthetic_secret
from qualification_profile import GUARDS
from restricted import IMAGE, Restricted, RestrictedRemote
from test_owner_http import FramedOwner
from test_uks_profile import JOB
from uks import UKS
from wire import Refused

from workspace import Workspace


class TestAdapter(Shutdown, PullCase):
    def setUp(self):
        super().setUp()

        def api(_driver, verb, kind, *args, body=None):
            if verb == "get" and kind == "networkpolicies.networking.k8s.io":
                return self.pods.network()
            if verb == "get" and kind == "pod":
                return self.pods.read()
            if verb == "create":
                return self.pods.create(body)
            self.assertEqual(verb, "delete")
            return self.pods.delete(body["preconditions"]["uid"])

        self.enterContext(patch.object(UKS, "api", api))
        self.enterContext(
            patch.object(
                UKS,
                "_command_args",
                side_effect=lambda _driver, action, uid: self.pods.command(action, uid),
            )
        )
        profile = {"image": IMAGE, "verified": dict.fromkeys(GUARDS, True)}
        with patch("uks.profile", return_value=profile):
            self.remote = RestrictedRemote(
                None, self.owner, self.store, verify_reader=lambda: IMAGE
            )
            self.worker = self.remote.worker
        self.worker.confirm_absent = lambda: self.assertIsNone(self.pods.current())

    def test_success(self):
        result = self.exercise()
        self.assertEqual(result["image"], IMAGE)
        self.assertEqual(result["operator_checks"], dict.fromkeys(GUARDS, True))
        self.assertIsNot(result["operator_checks"], self.remote.p["verified"])
        self.assertEqual(result["events"][-2:], ["removed", "delivered"])
        self.assertEqual(self.worker.journal.read()["phase"], "closed")
        self.assertEqual(self.pods.calls, ["create", "check", "stop", "delete"])
        self.assertEqual(
            self.worker.expected["spec"]["imagePullSecrets"], [{"name": PULL_NAME}]
        )
        self.assertEqual(self.worker.expected["spec"]["containers"][0]["image"], IMAGE)
        row = self.store.get(self.remote.assignment)
        self.assertEqual(
            Workspace(row).git("show", result["branch"] + ":index.html"), AFTER
        )
        encoded = synthetic_secret(self.remote.assignment)["data"][".dockerconfigjson"]
        self.assertNotIn(encoded, str(list(self.store.db.iterdump())))
        self.assertNotIn(encoded, str((result, self.worker.expected)))

    def test_missing_operator_guard(self):
        self.remote.p["verified"].pop("continuous_cni_isolation")
        with self.assertRaises(Refused):
            self.exercise()
        self.assertFalse(self.pods.calls)
        self.assertIsNone(self.owner.uid())
        self.confirm.assert_not_called()

    def test_conflict_on_last_read_before_delete(self):
        original = self.pods.read
        stopped_reads = 0

        def conflict():
            nonlocal stopped_reads
            if self.pods.calls[-1:] == ["stop"]:
                stopped_reads += 1
                if stopped_reads == 2:
                    self.pods.obj["metadata"]["generation"] += 1
            return original()

        with patch.object(self.pods, "read", side_effect=conflict):
            self.blocked()
        self.assertEqual(stopped_reads, 2)
        self.assertEqual(self.pods.calls, ["create", "check", "stop"])
        self.assertIsNotNone(self.pods.current())
        self.assert_submission_held()

    def test_missing_qualification_preflight(self):
        self.remote.verify_reader = lambda: None
        with self.assertRaises(Refused):
            self.exercise()
        self.assertFalse(self.pods.calls)
        self.assertIsNone(self.owner.uid())
        self.assertFalse(self.store.get(self.remote.assignment)["reserved"])

    def test_wrong_image(self):
        with (
            patch("uks.profile", return_value={"image": IMAGE[:-1] + "0"}),
            self.assertRaises(Refused),
        ):
            Restricted(None, self.owner, lambda: True, self.store)
        self.assertIsNone(self.owner.uid())

    def test_driver_refuses_secret_operation(self):
        with self.assertRaises(Refused):
            self.worker.api("get", "secret", PULL_NAME)

    def test_owner_receipts_allow_clean_delivery(self):
        self.owner = self.worker.owner = FramedOwner(short=False)
        result = self.exercise()
        self.assertEqual(self.worker.journal.read()["phase"], "closed")
        self.assertEqual(result["events"][-2:], ["removed", "delivered"])

    def test_truncated_final_owner_read(self):
        self.owner = self.worker.owner = FramedOwner(short=True)
        self.blocked()
        self.assertEqual(self.owner.reads, 2)
        self.assertEqual(self.worker.journal.read()["phase"], "deleting")
        self.assertIsNone(self.pods.current())
        self.assertIsNone(self.owner.uid())
        self.assertTrue(self.store.get(self.remote.assignment)["reserved"])

    def test_conflict_during_owner_delete(self):
        self.refuse_absence(1, {"code": 404.0})

    def test_conflict_at_journal_release(self):
        self.refuse_absence(2, {"message": 'secrets "other" not found'})

    def refuse_absence(self, at, change):
        self.owner = self.worker.owner = FixtureOwner(conflict_at=at, change=change)
        self.blocked()
        self.assertEqual(self.owner.reads, at)
        self.assertEqual(self.worker.journal.read()["phase"], "deleting")
        self.assertIsNone(self.pods.current())
        self.assertIsNone(self.owner.uid())
        self.assertTrue(self.store.get(self.remote.assignment)["reserved"])

    def test_malformed_absence_before_staging(self):
        expected = not_found()
        for status, reply in [
            (200, None),
            (404, None),
            (404.0, expected),
            (404, expected | {"details": {"name": "other", "kind": "secrets"}}),
            (404, expected | {"details": {"name": PULL_NAME, "kind": "pods"}}),
            (404, expected | {"code": 404.0}),
            (404, expected | {"status": "Success"}),
            (404, expected | {"message": 'secrets "other" not found'}),
            (404, {k: v for k, v in expected.items() if k != "message"}),
        ]:
            with self.subTest(status=status, reply=reply):
                api = Mock(return_value=(status, reply))
                owner = Owner(Admission(JOB, IMAGE), api, synthetic_secret(JOB))
                with self.assertRaises(Refused):
                    owner.create()
                api.assert_called_once_with("GET", "secrets/" + PULL_NAME)

    def test_missing_credential_removal_proof(self):
        with patch.object(self.owner, "delete", return_value=None):
            self.blocked()
        self.assertEqual(self.worker.journal.read()["phase"], "deleting")
        self.assertIsNotNone(self.owner.uid())
        self.assertIsNone(self.pods.current())


if __name__ == "__main__":
    unittest.main()
