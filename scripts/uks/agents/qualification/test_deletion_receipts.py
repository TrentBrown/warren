"""Removal evidence must have one interpretation before any absence check."""

import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from observations import Observations
from offline.lab_requests import request
from pull_admission import DRIVER, OWNER, pull_manifest
from qualification_profile import manifest
from test_uks_lifecycle import terminal
from test_uks_profile import IMAGE, JOB, UID
from wire import Refused

SUCCESS = {"kind": "Status", "status": "Success"}
DETAILS = {"uid": UID, "name": JOB, "kind": "pods"}
FULL = SUCCESS | {"apiVersion": "v1", "metadata": {}, "details": DETAILS}


class DeletionStatus(unittest.TestCase):
    def check(self, reply, *, pull=False):
        expected = (pull_manifest if pull else manifest)(JOB, IMAGE)
        Observations().deleted(reply, expected, UID, "succeeded", receipt=True)

    def test_optional_fields_only_on_standard_path(self):
        self.check(FULL)
        self.check(FULL, pull=True)
        for extra in (
            {},
            {"details": {"uid": UID}},
            {"code": 200},
            {"details": DETAILS | {"group": ""}},
        ):
            with self.subTest(extra=extra):
                self.check(SUCCESS | extra)
                with self.assertRaises(Refused):
                    self.check(SUCCESS | extra, pull=True)

    def test_pod_cannot_double_as_error_status(self):
        for receipt in (True, False):
            observed = Observations()
            with self.subTest(receipt=receipt), self.assertRaises(Refused):
                observed.deleted(
                    terminal() | {"code": 409},
                    manifest(JOB, IMAGE),
                    UID,
                    "succeeded",
                    receipt=receipt,
                )
            self.assertTrue(observed.conflict)

    def test_contradictions_in_success(self):
        changes = [
            {"status": "Failure"},
            {"apiVersion": "v2"},
            {"code": 409},
            {"code": True},
            {"code": 200.0},
            {"code": "200"},
            {"reason": "Forbidden"},
            {"message": "conflict"},
            {"metadata": {"uid": "other"}},
            {"details": None},
            {"uid": "other"},
            {"error": "conflict"},
        ]
        for key in ("name", "kind", "group", "uid", "causes", "retryAfterSeconds"):
            changes.append({"details": DETAILS | {key: "other"}})
        for change in changes:
            for pull in (False, True):
                with self.subTest(change=change, pull=pull), self.assertRaises(Refused):
                    self.check(FULL | change, pull=pull)


class LabTransport(unittest.TestCase):
    @patch("ssl.create_default_context")
    @patch("http.client.HTTPSConnection")
    def test_raw_deletion_replies(self, connection, _context):
        client = connection.return_value
        response = client.getresponse.return_value
        response.status = 200
        for resource, user, body in (
            ("pods", DRIVER, {"kind": "Pod", "metadata": {"uid": UID}}),
            ("secrets", OWNER, FULL | {"details": DETAILS | {"kind": "secrets"}}),
        ):
            path = resource + "/" + JOB
            good = json.dumps(body).encode()
            response.read.return_value = good
            self.assertEqual(request("DELETE", path, user), (200, body))
            for raw in (
                good.replace(b'"uid":', b'"uid":"other","uid":'),
                good.replace(b'"uid":', b'"uid":"other","u\\u0069d":'),
                b'{"kind":"Failure",' + good[1:],
            ):
                with (
                    self.subTest(resource=resource, raw=raw),
                    self.assertRaises(Refused),
                ):
                    response.read.return_value = raw
                    request("DELETE", path, user)
        self.assertEqual(client.close.call_count, 8)


if __name__ == "__main__":
    unittest.main()
