"""Network-free regression tests. Live exercise is explicitly operator-run."""

import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path[:0] = [
    str(Path(__file__).resolve().parent),
    str(Path(__file__).resolve().parents[1]),
]
from qualification_profile import GUARDS, NS, isolated, manifest, profile, validate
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
    actual["status"] = {
        "phase": "Running",
        "containerStatuses": [
            {
                "name": "executor",
                "restartCount": 0,
                "ready": True,
                "containerID": "containerd://executor-a",
                "state": {"running": {}},
            }
        ],
    }
    return actual


class Restrictions(unittest.TestCase):
    def test_profile(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            config = root / "config"
            record = root / "profile"
            raw = {
                "contexts": [
                    {"name": "ctx", "context": {"cluster": "dev", "user": "operator"}}
                ],
                "clusters": [
                    {
                        "name": "dev",
                        "cluster": {
                            "server": "https://example.invalid",
                            "certificate-authority-data": "ca",
                        },
                    }
                ],
                "users": [{"name": "operator", "user": {"token": "synthetic"}}],
            }
            config.write_text(json.dumps(raw))
            config.chmod(0o600)
            settings = {
                "enabled": True,
                "context": "ctx",
                "image": IMAGE,
                "kubeconfig": str(config),
                "sha256": hashlib.sha256(config.read_bytes()).hexdigest(),
                "verified": dict.fromkeys(GUARDS, True),
            }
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
                    | {"sha256": hashlib.sha256(config.read_bytes()).hexdigest()}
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
        self.assertEqual(len(spec["containers"]), 1)
        self.assertEqual(
            spec["securityContext"]["seccompProfile"], {"type": "RuntimeDefault"}
        )
        security = spec["containers"][0]["securityContext"]
        self.assertNotIn("seccompProfile", security)
        self.assertTrue(security["runAsNonRoot"] and security["readOnlyRootFilesystem"])
        self.assertFalse(security["allowPrivilegeEscalation"])
        self.assertEqual(security["capabilities"], {"drop": ["ALL"]})
        for mutation in (
            {"containers": spec["containers"] * 2},
            {"securityContext": {"seccompProfile": {"type": "Unconfined"}}},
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
            {"uid": "other"},
            {"generation": 2},
            {"deletionTimestamp": "now"},
        ):
            actual = pod()
            actual["metadata"].update(patch_meta)
            with self.assertRaises(Refused):
                validate(actual, expected, UID)
        actual = pod()
        actual["status"]["containerStatuses"][0]["restartCount"] = 1
        with self.assertRaises(Refused):
            validate(actual, expected, UID)


if __name__ == "__main__":
    unittest.main()
