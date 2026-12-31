"""API lifecycle tests using the restricted manifest and an in-memory test double."""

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
from qualification_profile import NS, manifest
from test_uks_profile import IMAGE, JOB, POLICY, UID, pod
from uks import UKS
from wire import Refused

RECEIPT = b'{"kind":"Status","status":"Success"}'


def terminal(exit_code=0):
    data = pod()
    data["status"]["containerStatuses"][0]["ready"] = False
    data["status"]["phase"] = "Failed" if exit_code else "Succeeded"
    data["status"]["containerStatuses"][0]["state"] = {
        "terminated": {"reason": "Completed", "exitCode": exit_code}
    }
    return data


class Lifecycle(unittest.TestCase):
    def cluster(self):
        k = UKS.__new__(UKS)
        k.observed = Observations()
        k.uid = UID
        k.admission = None
        k.job = JOB
        k.expected = manifest(JOB, IMAGE)
        k.api = Mock()
        k.confirm_absent = Mock(return_value=None)
        return k

    def test_terminal_precedes_uid_delete(self):
        k = self.cluster()
        actual = terminal()
        k.api.side_effect = [json.dumps(actual).encode()] * 2 + [RECEIPT, b""]
        self.assertTrue(k.remove(UID))
        calls = k.api.call_args_list
        self.assertEqual(
            [call.args[0] for call in calls], ["get", "get", "delete", "get"]
        )
        self.assertEqual(calls[2].kwargs["body"]["preconditions"], {"uid": UID})
        self.assertIn(f"/api/v1/namespaces/{NS}/pods/{JOB}", calls[2].args)

    def test_only_empty_bytes_request_absence_confirmation(self):
        good = json.dumps(terminal()).encode()
        for raw in (b" ", b"\n", b"\v", b"\f", b"\r\n", b"{"):
            k = self.cluster()
            k.api.side_effect = [good, good, RECEIPT, raw, b""]
            with self.subTest(raw=raw), self.assertRaises(ValueError):
                k.remove(UID)
            self.assertTrue(k.observed.conflict)
            self.assertEqual(k.api.call_count, 4)

    def test_failed_exit_still_removes_but_forbids_release(self):
        for phase, code in (("Failed", 1), ("Failed", 0), ("Succeeded", 1)):
            k = self.cluster()
            actual = pod()
            actual["status"]["phase"] = phase
            actual["status"]["containerStatuses"][0]["ready"] = False
            actual["status"]["containerStatuses"][0]["state"] = {
                "terminated": {"reason": "Completed", "exitCode": code}
            }
            k.api.side_effect = [json.dumps(actual).encode()] * 2 + [RECEIPT, b""]
            self.assertFalse(k.remove(UID))
            self.assertEqual(k.api.call_args_list[2].args[0], "delete")

    def test_unverified_absence_or_replacement(self):
        actual = pod()
        actual["metadata"]["uid"] = "replacement"
        for data in [b"", json.dumps(actual).encode()]:
            k = self.cluster()
            k.api.return_value = data
            with self.assertRaises(Refused):
                k.remove(UID)
            k.api.assert_called_once()
            self.assertEqual(k.api.call_args.args[0], "get")

    @patch("uks.verify_config")
    @patch("uks.sp.run")
    def test_full_api_sequence(self, run, config):
        k = self.cluster()
        k.job = k.uid = None
        k.p = {"image": IMAGE, "context": "dev", "kubeconfig": "/private/qualification"}
        actual = pod()
        requests = []

        def reply(verb, kind, *args, body=None):
            requests.append((verb, kind))
            if kind == "networkpolicies.networking.k8s.io":
                return json.dumps({"items": [POLICY]}).encode()
            if verb == "create":
                self.assertEqual(body, manifest(JOB, IMAGE))
                created = pod()
                created["status"] = {"phase": "Pending"}
                del created["spec"]["nodeName"]
                return json.dumps(created).encode()
            if verb == "delete":
                self.assertEqual(actual["status"]["phase"], "Succeeded")
                self.assertEqual(body["preconditions"], {"uid": UID})
                actual["metadata"].update(
                    generation=2,
                    deletionTimestamp="2026-12-29T00:00:00Z",
                    deletionGracePeriodSeconds=0,
                )
                response = json.dumps(actual).encode()
                actual.clear()
                return response
            return json.dumps(actual).encode() if actual else b""

        def stop(args, **kwargs):
            self.assertEqual(args[-2:], ["stop", UID])
            actual["status"]["phase"] = "Succeeded"
            actual["status"]["containerStatuses"][0]["ready"] = False
            actual["status"]["containerStatuses"][0]["state"] = {
                "terminated": {"reason": "Completed", "exitCode": 0}
            }

        k.api.side_effect = reply
        run.side_effect = stop
        self.assertEqual(k.create(JOB), UID)
        for action in ("serve", "check"):
            args = k.command(action)
            self.assertEqual(args[-2:], [action, UID])
            self.assertIn(NS, args)
            self.assertIn(JOB, args)
        k.remove(UID)
        self.assertEqual(sum(x[0] == "create" for x in requests), 1)
        self.assertEqual(requests[-1], ("get", "pod"))
        self.assertGreaterEqual(config.call_count, 3)

    def test_preselected_node(self):
        k = self.cluster()
        k.guard = Mock()
        k.admission = pod()
        with self.assertRaises(Refused):
            k.identity()
        with self.assertRaises(Refused):
            k.remove(UID)
        with self.assertRaises(Refused):
            k.command("stop")
        k.api.assert_not_called()

    def test_conflicting_terminal_observations(self):
        success = json.dumps(terminal()).encode()
        failed = json.dumps(terminal(1)).encode()
        for pair in ((failed, success), (success, failed)):
            k = self.cluster()
            k.api.side_effect = pair
            with self.assertRaises(Refused):
                k.remove(UID)

    def test_deleting_observations(self):
        good = json.dumps(terminal()).encode()
        for fault in ("phase", "restart", "generation", "shape", None):
            record = terminal(int(fault == "phase"))
            record["metadata"]["deletionTimestamp"] = "2026-01-01T00:00:00Z"
            if fault == "restart":
                record["status"]["containerStatuses"][0]["restartCount"] = 1
            if fault == "generation":
                record["metadata"]["generation"] = 2
            if fault == "shape":
                record["spec"]["hostPID"] = True
            for response in (
                [RECEIPT, json.dumps(record).encode()],
                [json.dumps(record).encode()],
            ):
                k = self.cluster()
                k.api.side_effect = [good, good, *response, b""]
                if fault:
                    with self.assertRaises(Refused):
                        k.remove(UID)
                else:
                    with patch("uks.time.sleep"):
                        self.assertTrue(k.remove(UID))

    def test_guard_changed(self):
        k = self.cluster()
        k.api.return_value = json.dumps({"items": [POLICY, POLICY]}).encode()
        with self.assertRaises(ValueError):
            k.command("serve")
        self.assertEqual(k.api.call_count, 1)


if __name__ == "__main__":
    unittest.main()
