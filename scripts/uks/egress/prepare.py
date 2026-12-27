"""Operator-only address lookup and offline resource renderer. No cluster client."""

import json
import re
import socket
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from snapshot import HOSTS, LIFETIME, MAX_BYTES, PORT, parse, require


def lookup(run):
    issued = int(time.time())
    pins = {}
    for host in HOSTS:
        records = socket.getaddrinfo(
            host + ".", 443, socket.AF_INET, socket.SOCK_STREAM
        )
        pins[host] = sorted({item[4][0] for item in records})
    return parse(json.dumps({"runId": run, "issued": issued, "pins": pins}))


def policies(namespace, label, pins):
    def policy(name, selector, **rules):
        return {
            "apiVersion": "networking.k8s.io/v1",
            "kind": "NetworkPolicy",
            "metadata": {"name": name, "namespace": namespace},
            "spec": {
                "podSelector": selector,
                "policyTypes": ["Ingress", "Egress"],
                **rules,
            },
        }

    source = {
        "namespaceSelector": {
            "matchLabels": {"kubernetes.io/metadata.name": "warren-external-workers"}
        },
        "podSelector": {"matchLabels": label},
    }
    addresses = sorted({ip for group in pins.values() for ip in group})
    return [
        policy("deny", {}),
        policy(
            "tunnel",
            {"matchLabels": label},
            ingress=[{"from": [source], "ports": [{"port": PORT, "protocol": "TCP"}]}],
            egress=[
                {
                    "to": [{"ipBlock": {"cidr": ip + "/32"}} for ip in addresses],
                    "ports": [{"port": 443, "protocol": "TCP"}],
                }
            ],
        ),
    ]


def proxy_pod(namespace, label, plan, image, pull):
    return {
        "apiVersion": "v1",
        "kind": "Pod",
        "metadata": {"name": "proxy", "namespace": namespace, "labels": label},
        "spec": {
            "restartPolicy": "Never",
            "terminationGracePeriodSeconds": 1,
            "activeDeadlineSeconds": LIFETIME,
            "enableServiceLinks": False,
            "automountServiceAccountToken": False,
            "imagePullSecrets": [{"name": pull}],
            "nodeSelector": {
                "kubernetes.io/os": "linux",
                "kubernetes.io/arch": "amd64",
            },
            "securityContext": {
                "seccompProfile": {"type": "RuntimeDefault"},
                "supplementalGroupsPolicy": "Strict",
            },
            "dnsPolicy": "None",
            "dnsConfig": {"nameservers": ["127.0.0.1"]},
            "containers": [
                {
                    "name": "proxy",
                    "image": image,
                    "imagePullPolicy": "Always",
                    "startupProbe": {
                        "exec": {
                            "command": [
                                "/usr/local/bin/python3",
                                "-IB",
                                "-c",
                                "import socket; socket.create_connection(('127.0.0.1',3128),timeout=1).close()",
                            ]
                        },
                        "periodSeconds": 2,
                        "timeoutSeconds": 2,
                        "failureThreshold": 10,
                    },
                    "env": [
                        {
                            "name": "SNAPSHOT",
                            "value": json.dumps(plan, separators=(",", ":")),
                        }
                    ],
                    "securityContext": {
                        "runAsNonRoot": True,
                        "runAsUser": 1000,
                        "runAsGroup": 1000,
                        "readOnlyRootFilesystem": True,
                        "allowPrivilegeEscalation": False,
                        "capabilities": {"drop": ["ALL"]},
                    },
                    "resources": {
                        "requests": {
                            "cpu": "50m",
                            "memory": "64Mi",
                            "ephemeral-storage": "16Mi",
                        },
                        "limits": {
                            "cpu": "500m",
                            "memory": "128Mi",
                            "ephemeral-storage": "64Mi",
                        },
                    },
                }
            ],
        },
    }


def render(data, image, pull):
    plan = parse(data)
    require(
        re.fullmatch(
            r"ghcr\.io/[a-z0-9]+(?:-[a-z0-9]+)*/warren-egress@sha256:[a-f0-9]{64}",
            image,
        )
    )
    require(pull in ("proxy-pull-a", "proxy-pull-b"))
    run = plan["runId"]
    namespace = "warren-egress-" + run[4:]
    label = {"warren.io/run-id": run}
    return {
        "namespace": {
            "apiVersion": "v1",
            "kind": "Namespace",
            "metadata": {
                "name": namespace,
                "labels": {"pod-security.kubernetes.io/enforce": "restricted"},
            },
        },
        "policies": policies(namespace, label, plan["pins"]),
        "pod": proxy_pod(namespace, label, plan, image, pull),
    }


if __name__ == "__main__":
    try:
        match sys.argv[1:]:
            case ["lookup", run]:
                output = lookup(run)
            case ["render", image, pull]:
                output = render(sys.stdin.buffer.read(MAX_BYTES + 1), image, pull)
            case _:
                raise ValueError()
        print(json.dumps(output, indent=2))
    except (ValueError, TypeError, OSError, RecursionError):
        sys.exit("Refused. Check the lookup, snapshot, image and pull slot.")
