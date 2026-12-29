"""Network-free regression tests. Live exercise is explicitly operator-run."""

import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path[:0] = [
    str(Path(__file__).resolve().parent),
    str(Path(__file__).resolve().parents[1]),
]
from qualification_profile import GUARDS, NS, isolated, manifest, profile, validate
from uks import UKS
from wire import Refused

JOB = "agent-" + "a" * 32
UID = "00000000-0000-0000-0000-000000000001"
IMAGE = "ghcr.io/example/challenge@sha256:" + "a" * 64
POLICY = {
    "metadata": {"namespace": NS},
    "spec": {"podSelector": {}, "policyTypes": ["Ingress", "Egress"]},
}


def pod():
    actual = manifest(JOB, IMAGE)
    actual["metadata"].update(uid=UID, generation=1)
    actual["spec"].update(nodeName="node1", serviceAccount="default", priority=0)
    actual["status"] = dict(
        phase="Running",
        containerStatuses=[
            dict(name="executor", restartCount=0, ready=True, state={"running": {}})
        ],
    )
    return actual


class Restrictions(unittest.TestCase):
    def test_profile(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            config = root / "config"
            record = root / "profile"
            raw = dict(
                contexts=[
                    dict(name="ctx", context=dict(cluster="dev", user="operator"))
                ],
                clusters=[
                    dict(
                        name="dev",
                        cluster={
                            "server": "https://example.invalid",
                            "certificate-authority-data": "ca",
                        },
                    )
                ],
                users=[dict(name="operator", user={"token": "synthetic"})],
            )
            config.write_text(json.dumps(raw))
            config.chmod(0o600)
            settings = dict(
                enabled=True,
                context="ctx",
                image=IMAGE,
                kubeconfig=str(config),
                sha256=hashlib.sha256(config.read_bytes()).hexdigest(),
                verified=dict.fromkeys(GUARDS, True),
            )
            record.touch(mode=0o600)
            for mutation in (
                {"enabled": False},
                {"verified": {}},
                {"sha256": "0" * 64},
                {"image": "demo:latest"},
                {"context": "wrong"},
                {"command": "unsupported"},
            ):
                record.write_text(json.dumps(settings | mutation))
                with self.assertRaises(Refused):
                    profile(record)
            record.write_text(json.dumps(settings))
            self.assertEqual(profile(record), settings)
            config.chmod(0o644)
            with self.assertRaises(Refused):
                profile(record)
            config.chmod(0o600)
            raw["users"][0]["user"] = {"exec": {"command": "unsupported"}}
            config.write_text(json.dumps(raw))
            record.write_text(
                json.dumps(
                    settings
                    | dict(sha256=hashlib.sha256(config.read_bytes()).hexdigest())
                )
            )
            with self.assertRaises(Refused):
                profile(record)

    def test_isolation(self):
        isolated([POLICY])
        for policies in (
            [],
            [POLICY, POLICY],
            [POLICY | {"spec": POLICY["spec"] | {"egress": [{}]}}],
            [
                POLICY
                | {
                    "spec": POLICY["spec"]
                    | {"podSelector": {"matchLabels": {"role": "api"}}}
                }
            ],
        ):
            with self.assertRaises((Refused, ValueError)):
                isolated(policies)

    def test_shape(self):
        expected = manifest(JOB, IMAGE)
        self.assertEqual(validate(pod(), expected, UID), "ready")
        spec = expected["spec"]
        self.assertEqual(spec["activeDeadlineSeconds"], 600)
        self.assertFalse(spec["automountServiceAccountToken"])
        self.assertTrue(
            all(v["emptyDir"]["medium"] == "Memory" for v in spec["volumes"])
        )
        security = spec["containers"][0]["securityContext"]
        self.assertTrue(security["runAsNonRoot"] and security["readOnlyRootFilesystem"])
        self.assertFalse(security["allowPrivilegeEscalation"])
        self.assertEqual(security["capabilities"], {"drop": ["ALL"]})
        for mutation in (
            {"hostNetwork": True},
            {"automountServiceAccountToken": True},
            {"activeDeadlineSeconds": 900},
            {"initContainers": [{}]},
            {"volumes": []},
            {"ephemeralContainers": [{}]},
        ):
            actual = pod()
            actual["spec"].update(mutation)
            with self.assertRaises(Refused):
                validate(actual, expected, UID)

    def test_replacement(self):
        expected = manifest(JOB, IMAGE)
        for patch_meta in (
            dict(uid="other"),
            dict(generation=2),
            dict(deletionTimestamp="now"),
        ):
            actual = pod()
            actual["metadata"].update(patch_meta)
            with self.assertRaises(Refused):
                validate(actual, expected, UID)
        actual = pod()
        actual["status"]["containerStatuses"][0]["restartCount"] = 1
        with self.assertRaises(Refused):
            validate(actual, expected, UID)

    def cluster(self):
        k = UKS.__new__(UKS)
        k.uid = UID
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
        k.remove(UID)
        calls = k.api.call_args_list
        self.assertEqual(
            [call.args[0] for call in calls], ["get", "get", "delete", "get"]
        )
        self.assertEqual(calls[2].kwargs["body"]["preconditions"], {"uid": UID})
        self.assertIn(f"/api/v1/namespaces/{NS}/pods/{JOB}", calls[2].args)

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
        k.p = dict(image=IMAGE, context="dev", kubeconfig="/private/qualification")
        actual = pod()
        requests = []

        def reply(verb, kind, *args, body=None):
            requests.append((verb, kind))
            if kind == "networkpolicies.networking.k8s.io":
                return json.dumps(dict(items=[POLICY])).encode()
            if verb == "create":
                self.assertEqual(body, manifest(JOB, IMAGE))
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

    def test_guard_changed(self):
        k = self.cluster()
        k.api.return_value = json.dumps(dict(items=[POLICY, POLICY])).encode()
        with self.assertRaises(ValueError):
            k.command("serve")
        self.assertEqual(k.api.call_count, 1)


if __name__ == "__main__":
    unittest.main()
