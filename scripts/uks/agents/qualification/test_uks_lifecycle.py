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
from qualification_profile import NS, manifest
from test_uks_profile import IMAGE, JOB, POLICY, UID, pod
from uks import UKS
from wire import Refused


class Lifecycle(unittest.TestCase):
    def cluster(self):
        k = UKS.__new__(UKS)
        k.uid = UID
        k.admission = None
        k.job = JOB
        k.expected = manifest(JOB, IMAGE)
        k.api = Mock()
        return k

    def test_terminal_precedes_uid_delete(self):
        k = self.cluster()
        actual = pod()
        actual["status"]["phase"] = "Succeeded"
        actual["status"]["containerStatuses"][0]["state"] = {
            "terminated": {"exitCode": 0}
        }
        k.api.side_effect = [json.dumps(actual).encode()] * 2 + [b"{}", b""]
        self.assertTrue(k.remove(UID))
        calls = k.api.call_args_list
        self.assertEqual(
            [call.args[0] for call in calls], ["get", "get", "delete", "get"]
        )
        self.assertEqual(calls[2].kwargs["body"]["preconditions"], {"uid": UID})
        self.assertIn(f"/api/v1/namespaces/{NS}/pods/{JOB}", calls[2].args)

    def test_failed_exit_still_removes_but_forbids_release(self):
        for phase, code in (("Failed", 1), ("Failed", 0), ("Succeeded", 1)):
            k = self.cluster()
            actual = pod()
            actual["status"]["phase"] = phase
            actual["status"]["containerStatuses"][0]["state"] = {
                "terminated": {"exitCode": code}
            }
            k.api.side_effect = [json.dumps(actual).encode()] * 2 + [b"{}", b""]
            self.assertFalse(k.remove(UID))
            self.assertEqual(k.api.call_args_list[2].args[0], "delete")

    def test_unverified_absence_or_replacement(self):
        k = self.cluster()
        actual = pod()
        actual["metadata"]["uid"] = "replacement"
        for data in [b"", json.dumps(actual).encode()]:
            k.api.return_value = data
            with self.assertRaises(Refused):
                k.remove(UID)
        self.assertTrue(all(call.args[0] == "get" for call in k.api.call_args_list))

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
                del created["spec"]["nodeName"]
                return json.dumps(created).encode()
            if verb == "delete":
                self.assertEqual(actual["status"]["phase"], "Succeeded")
                self.assertEqual(body["preconditions"], {"uid": UID})
                actual.clear()
            return json.dumps(actual).encode() if actual else b""

        def stop(args, **kwargs):
            self.assertEqual(args[-2:], ["stop", UID])
            actual["status"]["phase"] = "Succeeded"
            actual["status"]["containerStatuses"][0]["state"] = {
                "terminated": {"exitCode": 0}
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
        k.api.assert_not_called()

    def test_guard_changed(self):
        k = self.cluster()
        k.api.return_value = json.dumps({"items": [POLICY, POLICY]}).encode()
        with self.assertRaises(ValueError):
            k.command("serve")
        self.assertEqual(k.api.call_count, 1)


if __name__ == "__main__":
    unittest.main()
