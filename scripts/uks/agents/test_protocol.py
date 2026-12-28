"""MCP requests, Pod invariant checks and workspace protocol."""

import copy
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import operator_session as op
import pod
import wire
from session_fixtures import CONFIG, UID, SessionFixture

import server


class Protocol(SessionFixture):
    def test_mcp_protocol(self):
        def request(action, **args):
            params = {"name": "warren_agent_" + action, "arguments": args}
            message = {"method": "tools/call", "params": params, "jsonrpc": "2.0", "id": 1}
            return server.handle(self.store, message)

        result = request("start", provider="codex", commit=self.base, prompt="say hi")
        job = json.loads(result["content"][0]["text"])["id"]
        self.assertIn("pending", request("status", job=job)["content"][0]["text"])
        self.assertTrue(request("result", job=job)["isError"])
        self.assertIn("cancelled", request("cancel", job=job)["content"][0]["text"])
        self.assertTrue(
            request("start", provider="claude", commit=self.base, prompt="do it", path="/")[
                "isError"
            ]
        )
        for provider, prompt in (("api", "ask"), ("claude", "x" * 32769), ("codex", "")):
            self.assertTrue(
                request("start", provider=provider, commit=self.base, prompt=prompt)["isError"]
            )

    def test_pod_identity_and_placement(self):
        obj = pod.manifest(self.store.get(self.job()), CONFIG, b"secret prompt")
        self.assertNotIn("secret prompt", json.dumps(obj))
        spec = obj["spec"]
        self.assertFalse(spec["automountServiceAccountToken"])
        self.assertEqual(spec["activeDeadlineSeconds"], 1800)
        self.assertTrue(all("emptyDir" in v for v in spec["volumes"]))
        self.assertFalse(any(v["name"] == "login" for v in spec["containers"][1]["volumeMounts"]))
        actual = copy.deepcopy(obj)
        actual["metadata"]["uid"] = UID
        actual["status"] = {
            "phase": "Running",
            "containerStatuses": [{"ready": True, "restartCount": 0, "state": {"running": {}}}] * 2,
        }
        # Kubernetes omits false on non-pointer bool fields when serializing.
        mounts = actual["spec"]["containers"][0]["volumeMounts"]
        mounts[0].pop("readOnly", None)
        self.assertTrue(pod.observed(actual, obj, UID))
        writable_checks = copy.deepcopy(actual)
        writable_checks["spec"]["containers"][1]["volumeMounts"][0].pop("readOnly")
        with self.assertRaises(wire.Refused):
            pod.observed(writable_checks, obj, UID)
        with self.assertRaises(wire.Refused):
            pod.observed(actual, obj, "new")
        for key, val in (
            ("automountServiceAccountToken", True),
            ("hostNetwork", True),
            ("activeDeadlineSeconds", 12345),
            ("volumes", []),
        ):
            with self.assertRaises(wire.Refused):
                pod.observed(dict(actual, spec=dict(spec, **{key: val})), obj, UID)

    def test_wrong_uid_cleanup_refused(self):
        cluster = op.Cluster(CONFIG, self.job())
        cluster.uid = UID
        cluster.get = lambda: {"metadata": {"uid": "replaced"}}
        with self.assertRaises(wire.Refused):
            cluster.remove()

    def test_wire_rejects_unsafe_files(self):
        for path in ("/hidden", "../sibling", ".git/config", ".codex/config.toml", ".env"):
            with self.assertRaises(wire.Refused):
                wire.encode({path: (0o644, b"")})
        with self.assertRaises(wire.Refused):
            wire.collect(self.repo)
        data = wire.encode({"ok": (0o644, b"text")})
        for raw in (data + data, data[:-1]):
            with self.assertRaises(wire.Refused):
                wire.decode(raw)


if __name__ == "__main__":
    unittest.main()
