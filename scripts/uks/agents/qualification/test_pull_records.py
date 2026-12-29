"""An isolated contradictory receipt at either edge must stop delivery."""

import copy
import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from pull_fixtures import PullCase
from qualification_profile import DEFAULTS
from test_uks_lifecycle import terminal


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
            mutate(obj)
            return obj

        self.pods.current = changed
        self.blocked()
        self.assertTrue(self.worker.observed.conflict)
        self.assertEqual(self.pods.calls, ["create", "check", "stop"])
        self.assertIsNone(self.owner.uid())
        self.assertIsNotNone(current())

    def test_delete_old_label(self):
        self.bad_delete(
            lambda obj: obj["metadata"].update(
                labels={"warren.io/qualification": "other"}
            )
        )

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


if __name__ == "__main__":
    unittest.main()
