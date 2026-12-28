"""Closed Kubernetes profile for the Warren supervised controller."""

import hashlib
import json
import re
from ipaddress import IPv4Address, IPv4Network
from pathlib import Path

from wire import require

NS = "warren-supervised"
WORKER = ["/usr/local/bin/python3", "-IB", "/opt/worker.py"]
UID = "metadata.uid"
PRIVATE = ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")


def profile(path):
    p = json.loads(Path(path).read_bytes())
    require(
        set(p)
        == {
            "enabled",
            "context",
            "kubeconfig",
            "sha256",
            "proxy",
            "image",
            "checks",
            "limits",
            "check",
            "lifetime",
        }
    )
    require(p["enabled"] is True and p["context"] and Path(p["kubeconfig"]).is_absolute())
    require(hashlib.sha256(Path(p["kubeconfig"]).read_bytes()).hexdigest() == p["sha256"])
    require(any(IPv4Address(p["proxy"]) in IPv4Network(net) for net in PRIVATE))
    for key in ("image", "checks"):
        require(re.fullmatch(r"ghcr\.io/[a-z0-9_-]+/[a-z0-9_-]+@sha256:[a-f0-9]{64}", p[key]))
    require(p["image"] != p["checks"])
    require(
        type(p["check"]) is list
        and p["check"]
        and p["check"][0].startswith("/")
        and all(type(arg) is str and arg and "\0" not in arg for arg in p["check"])
    )
    require(set(p["limits"]) == {"total", "claude", "codex"})
    require(all(type(n) is int and 0 <= n <= 64 for n in p["limits"].values()))
    require(type(p["lifetime"]) is int and 600 <= p["lifetime"] <= 28800)
    return p


def volume(name, limit):
    return {"name": name, "emptyDir": {"medium": "Memory", "sizeLimit": limit}}


def container(p, name, env):
    agent = name == "agent"
    mounts = [
        {"name": "work", "mountPath": "/workspace"},
        {"name": name + "-tmp", "mountPath": "/tmp"},
    ]
    if agent:
        mounts.append({"name": "login", "mountPath": "/session"})
    else:
        mounts[0]["readOnly"] = True
    resources = {"cpu": "1", "memory": "2Gi", "ephemeral-storage": "1Gi"}
    return {
        "name": name,
        "image": p["image" if agent else "checks"],
        "imagePullPolicy": "Always",
        "command": [*WORKER, "wait"] if agent else ["/bin/sleep", "infinity"],
        "securityContext": {
            "runAsUser": 1000,
            "runAsGroup": 1000,
            "runAsNonRoot": True,
            "allowPrivilegeEscalation": False,
            "readOnlyRootFilesystem": True,
            "capabilities": {"drop": ["ALL"]},
        },
        "resources": {"requests": resources, "limits": resources},
        "env": env,
        "volumeMounts": mounts,
    }


def manifest(row, p, packet):
    uid = {"name": "POD_UID", "valueFrom": {"fieldRef": {"apiVersion": "v1", "fieldPath": UID}}}
    env = [
        uid,
        {"name": "PROVIDER", "value": row["provider"]},
        {"name": "HTTPS_PROXY", "value": f"http://{p['proxy']}:3128"},
        {"name": "PACKET", "value": hashlib.sha256(packet).hexdigest()},
    ]
    spec = {
        "restartPolicy": "Never",
        "activeDeadlineSeconds": p["lifetime"],
        "enableServiceLinks": False,
        "serviceAccountName": "default",
        "automountServiceAccountToken": False,
        "dnsPolicy": "None",
        "dnsConfig": {"nameservers": ["127.0.0.1"]},
        "securityContext": {
            "fsGroup": 1000,
            "supplementalGroupsPolicy": "Strict",
            "seccompProfile": {"type": "RuntimeDefault"},
        },
        "volumes": [
            volume("work", "512Mi"),
            volume("agent-tmp", "256Mi"),
            volume("login", "256Mi"),
            volume("checks-tmp", "1Gi"),
        ],
        "containers": [container(p, "agent", env), container(p, "checks", [uid])],
    }
    return {
        "apiVersion": "v1",
        "kind": "Pod",
        "spec": spec,
        "metadata": {
            "namespace": NS,
            "name": row["id"],
            "labels": {"warren.io/session": row["id"]},
        },
    }


def observed(actual, expected, uid, logout=False):
    meta = actual["metadata"]
    require(
        meta["name"] == expected["metadata"]["name"]
        and meta["namespace"] == NS
        and meta["uid"] == uid
        and meta["labels"] == expected["metadata"]["labels"]
        and not meta.get("deletionTimestamp")
    )
    spec = actual["spec"].copy()
    for key in (
        "nodeName",
        "priority",
        "schedulerName",
        "terminationGracePeriodSeconds",
        "tolerations",
        "preemptionPolicy",
        "serviceAccount",
    ):
        spec.pop(key, None)
    for c in spec["containers"]:
        require(c.pop("terminationMessagePath", "/dev/termination-log") == "/dev/termination-log")
        require(c.pop("terminationMessagePolicy", "File") == "File")
    require(spec == expected["spec"], "Unexpected worker configuration")
    status = actual["status"]
    require(status["phase"] in ("Pending", "Running"))
    statuses = status.get("containerStatuses", [])
    if logout:
        # Never transfer project data in this mode. A failed checks sidecar
        # must not prevent the still-running agent from signing out.
        return any(
            c.get("name") == "agent" and not c["restartCount"] and "running" in c["state"]
            for c in statuses
        )
    return (
        status["phase"] == "Running"
        and len(statuses) == 2
        and all(c["ready"] and not c["restartCount"] and "running" in c["state"] for c in statuses)
    )
