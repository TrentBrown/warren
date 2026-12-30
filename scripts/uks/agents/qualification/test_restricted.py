"""Local adapter with scripted terminal Pod and actual disposable Git delivery."""

import sys
import unittest
from pathlib import Path
from unittest.mock import patch

here = Path(__file__).resolve().parent
sys.path[:0] = [str(here), str(here.parent)]
from exercise import AFTER
from pull_admission import PULL_NAME
from pull_fixtures import PullCase
from pull_owner import synthetic_secret
from restricted import IMAGE, Restricted, RestrictedRemote
from uks import UKS
from wire import Refused

from workspace import Workspace


class TestAdapter(PullCase):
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
        with patch("uks.profile", return_value={"image": IMAGE}):
            self.remote = RestrictedRemote(
                None, self.owner, self.store, verify_reader=lambda: IMAGE
            )
            self.worker = self.remote.worker

    def test_success(self):
        result = self.exercise()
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

    def test_missing_credential_removal_proof(self):
        with patch.object(self.owner, "delete", return_value=None):
            self.blocked()
        self.assertEqual(self.worker.journal.read()["phase"], "deleting")
        self.assertIsNotNone(self.owner.uid())
        self.assertIsNone(self.pods.current())


if __name__ == "__main__":
    unittest.main()
