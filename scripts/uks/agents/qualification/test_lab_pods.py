"""Exercise the scheduler-free lab at each evidence boundary without a cluster."""

import copy
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent), str(HERE / "offline")]
from lab_pods import Absent, Unscheduled
from pod_response import DEFAULTS
from pull_admission import DRIVER, pull_manifest
from restricted import IMAGE
from test_uks_profile import JOB, UID
from wire import Refused


class PodLab(unittest.TestCase):
    def test_absence_requires_exact_response(self):
        details = {"kind": "pods", "name": JOB}
        expected = {
            "kind": "Status",
            "apiVersion": "v1",
            "metadata": {},
            "status": "Failure",
            "reason": "NotFound",
            "message": f'pods "{JOB}" not found',
            "details": details,
            "code": 404,
        }
        with patch("lab_pods.request", return_value=(404, expected)) as get:
            self.assertIsNone(Absent(JOB).current())
            get.assert_called_once_with("GET", "pods/" + JOB, DRIVER)
            for code, reply in [
                (200, None),
                (404, None),
                (200, expected),
                (403, expected),
                (404, expected | {"details": details | {"name": "other"}}),
                (404, expected | {"details": details | {"kind": "secrets"}}),
                (404, expected | {"details": details | {"uid": UID}}),
                (404, expected | {"code": 409}),
                (404, expected | {"code": 404.0}),
                (404, expected | {"status": "Success"}),
                (404, expected | {"message": "other Pod"}),
                (404, expected | {"reason": "Forbidden"}),
            ]:
                get.return_value = code, reply
                with self.subTest(code=code, reply=reply), self.assertRaises(Refused):
                    Absent(JOB).current()

    def setUp(self):
        self.expected = pull_manifest(JOB, IMAGE)
        self.pod = copy.deepcopy(self.expected)
        self.pod["metadata"].update(uid=UID, generation=1)
        self.pod["spec"].update(DEFAULTS)
        self.pod["status"] = {"phase": "Pending", "qosClass": "Guaranteed"}

    def observe(self, observations, stage, reply):
        if stage == "create":
            return observations.created(reply, self.expected, UID)
        observations.created(self.pod, self.expected, UID)
        if stage == "get":
            return observations.observe(reply, self.expected, UID)
        observations.observe(self.pod, self.expected, UID)
        return observations.deleted(reply, self.expected, UID, "pending", receipt=True)

    def test_unbound_through_receipt(self):
        for stage in ("create", "get", "delete"):
            with self.subTest(stage=stage):
                self.observe(Unscheduled(), stage, self.pod)

    def test_latch_contradictions(self):
        bound = self.pod["spec"] | {"nodeName": "unexpected"}
        status = {
            "kind": "Status",
            "apiVersion": "v1",
            "metadata": {},
            "status": "Success",
            "details": {"name": JOB, "kind": "pods", "uid": UID},
        }
        for stage in ("create", "get", "delete"):
            for change in [
                {"spec": bound},
                {"spec": bound, "status": {"phase": "Running"}},
                {"status": self.pod["status"] | {"containerStatuses": []}},
                {"metadata": self.pod["metadata"] | {"uid": "foreign"}},
                {"spec": self.expected["spec"]},
                {"spec": self.pod["spec"] | {"priority": False}},
                {"status": {"phase": "Failed"}},
                {"kind": "Secret"},
                status,
            ]:
                observations = Unscheduled()
                reply = status if change is status else self.pod | change
                with self.subTest(stage=stage, change=change):
                    with self.assertRaises(Refused):
                        self.observe(observations, stage, reply)
                    self.assertTrue(observations.conflict)
                    with self.assertRaises(Refused):
                        observations.observe(self.pod, self.expected, UID)


if __name__ == "__main__":
    unittest.main()
