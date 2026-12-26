"""Synthetic data only. The lookup is stubbed and the output never applied."""

import json
import socket
import sys
import time
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import prepare
import snapshot

RUN = "run_123456789abc"
IMAGE = "ghcr.io/example/warren-egress@sha256:" + "a" * 64


def plan():
    return {
        "runId": RUN,
        "issued": int(time.time()),
        "pins": {host: ["1.1.1.1"] for host in snapshot.HOSTS},
    }


def render(data):
    return prepare.render(json.dumps(data), IMAGE, "proxy-pull-a")


class PinTests(unittest.TestCase):
    def test_absolute_ipv4_lookup_with_shared_answers(self):
        addr = (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("1.1.1.1", 443))
        with patch.object(socket, "getaddrinfo", return_value=[addr, addr]) as lookup:
            self.assertEqual(prepare.lookup(RUN)["pins"], plan()["pins"])
            self.assertEqual(
                [c.args for c in lookup.call_args_list],
                [
                    (h + ".", 443, socket.AF_INET, socket.SOCK_STREAM)
                    for h in snapshot.HOSTS
                ],
            )
        for records in ([], [addr, (*addr[:4], ("169.254.169.254", 443))]):
            with (
                patch.object(socket, "getaddrinfo", return_value=records),
                self.assertRaises(ValueError),
            ):
                prepare.lookup(RUN)

    def test_one_unsafe_answer_invalidates_entire_plan(self):
        for ip in (
            "0.0.0.0",
            "127.1.1.1",
            "10.0.0.2",
            "172.31.255.255",
            "192.168.8.2",
            "100.64.0.1",
            "169.254.169.254",
            "168.63.129.16",
            "192.0.0.9",
            "192.0.2.3",
            "192.31.196.1",
            "192.52.193.1",
            "192.175.48.1",
            "192.88.99.1",
            "198.18.0.1",
            "224.1.1.1",
            "255.255.255.255",
            "::ffff:1.2.3.4",
            "1.1.1.1",
            "1.2.003.4",
            "0x08080808",
            "8.8.8.8:443",
            "localhost",
            "8.8.8.8 ",
            134744072,
            None,
        ):
            with self.subTest(ip=ip), self.assertRaises(ValueError):
                data = plan()
                data["pins"]["claude.ai"].append(ip)
                render(data)

    def test_reject_malformed_and_expired_snapshots(self):
        p = plan()
        for value in (
            dict(p, runId="run_123"),
            dict(p, extra=True),
            dict(p, issued=True),
            dict(p, issued=p["issued"] + 60),
            dict(p, issued=p["issued"] - 900),
            dict(p, pins={}),
            dict(p, pins={**p["pins"], "github.com": ["1.1.1.1"]}),
            dict(p, pins={**p["pins"], "claude.ai": []}),
        ):
            with self.assertRaises(ValueError):
                render(value)
        with self.assertRaises(ValueError):
            snapshot.parse('{"runId":"run_123456789abc",' + json.dumps(p)[1:])
        with self.assertRaises(ValueError):
            snapshot.parse(json.dumps(p) + " " * 4096)
        for image, pull in (
            (IMAGE.split("@")[0], "proxy-pull-a"),
            (IMAGE, "worker-pull-a"),
        ):
            with self.assertRaises(ValueError):
                prepare.render(json.dumps(p), image, pull)

    def test_resources(self):
        p = plan()
        p["pins"]["claude.ai"].append("8.8.8.8")
        bundle = render(p)
        self.assertEqual(set(bundle), {"namespace", "policies", "pod"})
        ns = bundle["namespace"]["metadata"]
        self.assertEqual(ns["name"], "warren-egress-123456789abc")
        self.assertEqual(
            ns["labels"]["pod-security.kubernetes.io/enforce"], "restricted"
        )
        deny, allow = bundle["policies"]
        self.assertEqual(
            deny["spec"], {"podSelector": {}, "policyTypes": ["Ingress", "Egress"]}
        )
        for obj in (deny, allow, bundle["pod"]):
            self.assertEqual(obj["metadata"]["namespace"], ns["name"])
        policy = allow["spec"]
        label = {"matchLabels": {"warren.io/run-id": RUN}}
        self.assertEqual(policy["podSelector"], label)
        self.assertEqual(
            policy["ingress"],
            [
                {
                    "from": [
                        {
                            "namespaceSelector": {
                                "matchLabels": {
                                    "kubernetes.io/metadata.name": "warren-external-workers"
                                }
                            },
                            "podSelector": label,
                        }
                    ],
                    "ports": [{"protocol": "TCP", "port": 3128}],
                }
            ],
        )
        self.assertEqual(
            policy["egress"],
            [
                {
                    "to": [
                        {"ipBlock": {"cidr": ip + "/32"}}
                        for ip in ("1.1.1.1", "8.8.8.8")
                    ],
                    "ports": [{"protocol": "TCP", "port": 443}],
                }
            ],
        )
        pod = bundle["pod"]["spec"]
        self.assertEqual(pod["activeDeadlineSeconds"], 900)
        self.assertFalse(pod["automountServiceAccountToken"])
        self.assertFalse(pod.get("hostNetwork"))
        self.assertEqual(pod["restartPolicy"], "Never")
        self.assertEqual(pod["imagePullSecrets"], [{"name": "proxy-pull-a"}])
        (container,) = pod["containers"]
        self.assertEqual(container["image"], IMAGE)
        self.assertEqual(
            container["startupProbe"]["exec"]["command"],
            [
                "/usr/local/bin/python3",
                "-IB",
                "-c",
                "import socket; socket.create_connection(('127.0.0.1',3128),timeout=1).close()",
            ],
        )
        self.assertEqual(snapshot.parse(container["env"][0]["value"]), p)
        self.assertTrue(container["securityContext"]["readOnlyRootFilesystem"])
        self.assertEqual(container["securityContext"]["runAsUser"], 1000)


if __name__ == "__main__":
    unittest.main()
