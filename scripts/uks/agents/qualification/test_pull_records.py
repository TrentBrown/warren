"""An isolated contradictory receipt at either edge must stop delivery."""

import copy
import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from observations import Observations, deletion_status
from pull_admission import pull_manifest
from pull_fixtures import PullCase
from qualification_profile import DEFAULTS
from test_uks_lifecycle import terminal
from test_uks_profile import IMAGE, JOB, UID
from wire import Refused


class PullRecords(PullCase):
    def bad_create(self, extra):
        create = self.pods.create

        def changed(body):
            reply = json.loads(create(body))
            reply["metadata"].update(extra)
            return json.dumps(reply).encode()

        self.pods.create = changed
        self.blocked()
        self.assertTrue(self.worker.observed.conflict)
        self.assertEqual(self.pods.calls, ["create"])
        self.assertIsNone(self.owner.uid())

    def test_create_annotation(self):
        self.bad_create({"annotations": {"other": "x"}})

    def test_create_owner(self):
        self.bad_create({"ownerReferences": [{"name": "other"}]})

    def test_create_finalizer(self):
        self.bad_create({"finalizers": ["fixture.invalid/hold"]})

    def test_create_generate_name(self):
        self.bad_create({"generateName": "other-"})

    def bad_delete(self, mutate):
        current = self.pods.current

        def changed():
            obj = copy.deepcopy(current())
            if obj is not None:
                mutate(obj)
            return obj

        self.pods.current = changed
        self.blocked()
        self.assertTrue(self.worker.observed.conflict)
        self.assertEqual(self.pods.calls, ["create", "check", "stop"])
        self.assertIsNone(self.owner.uid())
        self.assertIsNotNone(current())

    def bad_status(self, details):
        delete = self.pods.delete

        def changed(uid):
            reply = json.loads(delete(uid))
            reply["details"] = details
            return json.dumps(reply).encode()

        self.pods.delete = changed
        self.blocked()
        self.assertTrue(self.worker.observed.conflict)
        self.assertIsNone(self.pods.current())
        self.assertIsNone(self.owner.uid())

    def test_foreign_status_no_uid(self):
        self.bad_status({"kind": "pods", "name": "other"})

    def test_foreign_status_correct_uid(self):
        self.bad_status({"uid": UID, "kind": "pods", "name": "other"})

    def test_malformed_status(self):
        self.bad_status(None)

    def test_delete_old_label(self):
        self.bad_delete(
            lambda obj: obj["metadata"].update(
                labels={"warren.io/qualification": "other"}
            )
        )

    def test_delete_old_ready(self):
        self.bad_delete(
            lambda obj: obj["status"].update(
                conditions=[{"type": "ContainersReady", "status": "True"}]
            )
        )
        self.assertEqual(self.worker.journal.read()["phase"], "disputed")

    def test_future_terminal_generation(self):
        read = self.pods.read

        def changed():
            reply = read()
            if reply and self.pods.calls[-1] == "stop":
                obj = json.loads(reply)
                obj["status"]["observedGeneration"] = 2
                return json.dumps(obj).encode()
            return reply

        self.pods.read = changed
        self.blocked()
        self.assertTrue(self.worker.observed.conflict)
        self.assertEqual(self.pods.calls, ["create", "check", "stop"])
        self.assertIsNone(self.owner.uid())
        self.assertEqual(self.worker.journal.read()["phase"], "disputed")

    def test_delete_old_restart(self):
        self.bad_delete(
            lambda obj: obj["status"]["containerStatuses"][0].update(restartCount=1)
        )

    def test_delete_old_result(self):
        self.bad_delete(lambda obj: obj.update(status=terminal(1)["status"]))

    def test_delete_old_duplicate_default(self):
        self.bad_delete(
            lambda obj: obj["spec"].update(tolerations=DEFAULTS["tolerations"] * 2)
        )

    def test_delete_old_annotation(self):
        self.bad_delete(lambda obj: obj["metadata"].update(annotations={"other": "x"}))


class LabReceipts(unittest.TestCase):
    def pending(self):
        pod = pull_manifest(JOB, IMAGE)
        actual = copy.deepcopy(pod)
        actual["metadata"].update(uid=UID, generation=1)
        actual["status"] = {"phase": "Pending"}
        return pod, actual

    def test_preassigned_creation(self):
        pod, actual = self.pending()
        actual["spec"]["nodeName"] = "unexpected"
        with self.assertRaises(Refused):
            Observations().created(actual, pod, UID)

    def test_other_deleted_pod(self):
        pod, actual = self.pending()
        observations = Observations()
        self.assertEqual(observations.created(actual, pod, UID), "pending")
        actual["metadata"]["uid"] = "different"
        with self.assertRaises(Refused):
            observations.deleted(actual, pod, UID, "pending", receipt=True)

    def test_other_deleted_secret(self):
        reply = {
            "kind": "Status",
            "apiVersion": "v1",
            "metadata": {},
            "status": "Success",
            "details": {"name": "pull", "kind": "secrets", "uid": UID},
        }
        deletion_status(reply, "secrets", "pull", UID)
        for key in ("uid", "name", "kind"):
            with self.assertRaises(Refused):
                deletion_status(
                    reply | {"details": reply["details"] | {key: "other"}},
                    "secrets",
                    "pull",
                    UID,
                )


if __name__ == "__main__":
    unittest.main()
