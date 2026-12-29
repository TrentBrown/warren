"""Closed qualification profile. Require a dedicated pre-provisioned namespace."""

import copy
import hashlib
import json
import os
import re
import stat
from pathlib import Path

import browser_policy
from container_status import classify
from wire import require

NS = "warren-qualification"
ENTRY = ["/usr/bin/python3", "-IB", "/opt/worker.py"]
GUARDS = {
    "signed_private_image",
    "node_pull_verified",
    "restricted_admission",
    "continuous_cni_isolation",
}


def private(path):
    info = path.lstat()
    require(
        path.is_absolute() and info.st_uid == os.getuid() and stat.S_ISREG(info.st_mode)
    )
    require(not info.st_mode & 0o077 and info.st_size <= 1 << 20)
    return path.read_bytes()


def profile(path, *, browser=False):
    p = json.loads(private(path))
    keys = {"enabled", "context", "kubeconfig", "sha256", "image", "verified"}
    guards = GUARDS
    if browser:
        keys.add("browser_seccomp_sha256")
        guards = GUARDS | browser_policy.GUARDS
        browser_policy.verify(p.get("browser_seccomp_sha256"))
    require(set(p) == keys)
    require(p["enabled"] is True and p["verified"] == dict.fromkeys(guards, True))
    require(all(flag is True for flag in p["verified"].values()))
    require(re.fullmatch(r"[a-zA-Z0-9_.-]{1,100}", p["context"]))
    require(
        re.fullmatch(
            r"ghcr\.io/[a-z0-9_-]+/[a-z0-9_-]+@sha256:[0-9a-f]{64}", p["image"]
        )
    )
    verify_config(p)
    return p


def verify_config(p):
    raw = private(Path(p["kubeconfig"]))
    require(hashlib.sha256(raw).hexdigest() == p["sha256"])
    config = json.loads(raw)
    (context,) = config["contexts"]
    (cluster,) = config["clusters"]
    (user,) = config["users"]
    require(
        context["name"] == p["context"]
        and context["context"]["cluster"] == cluster["name"]
    )
    require(context["context"]["user"] == user["name"])
    settings = cluster["cluster"]
    require(set(settings) == {"server", "certificate-authority-data"})
    require(re.fullmatch(r"https://[A-Za-z0-9.-]+(:[0-9]+)?/?", settings["server"]))
    require(settings["certificate-authority-data"])
    credentials = user["user"]
    require(
        set(credentials) in ({"token"}, {"client-certificate-data", "client-key-data"})
    )
    require(all(credentials.values()))


def manifest(job, image):
    require(re.fullmatch("agent-[0-9a-f]{32}", job))
    limits = {"cpu": "1", "memory": "2Gi", "ephemeral-storage": "1Gi"}
    mounts = {"work": "/work/A", "tmp": "/tmp", "shm": "/dev/shm"}
    uid = {
        "name": "POD_UID",
        "valueFrom": {"fieldRef": {"apiVersion": "v1", "fieldPath": "metadata.uid"}},
    }
    agent = {
        "name": "executor",
        "image": image,
        "imagePullPolicy": "Always",
        "command": [*ENTRY, "wait", "$(POD_UID)"],
        "resources": {"requests": limits, "limits": limits},
        "securityContext": {
            "runAsUser": 1000,
            "runAsGroup": 1000,
            "runAsNonRoot": True,
            "allowPrivilegeEscalation": False,
            "readOnlyRootFilesystem": True,
            "capabilities": {"drop": ["ALL"]},
        },
        "volumeMounts": [{"name": k, "mountPath": v} for k, v in mounts.items()],
        "env": [
            uid,
            {"name": "HOME", "value": "/tmp"},
            {"name": "CODEX_HOME", "value": "/tmp/codex-home"},
        ],
        "terminationMessagePath": "/dev/termination-log",
        "terminationMessagePolicy": "File",
    }
    return {
        "apiVersion": "v1",
        "kind": "Pod",
        "metadata": {
            "namespace": NS,
            "name": job,
            "labels": {"warren.io/qualification": job},
        },
        "spec": {
            "containers": [agent],
            "restartPolicy": "Never",
            "activeDeadlineSeconds": 600,
            "terminationGracePeriodSeconds": 10,
            "enableServiceLinks": False,
            "serviceAccountName": "default",
            "automountServiceAccountToken": False,
            "dnsPolicy": "None",
            "dnsConfig": {"nameservers": ["127.0.0.1"]},
            "schedulerName": "default-scheduler",
            "securityContext": {
                "fsGroup": 1000,
                "supplementalGroupsPolicy": "Strict",
                "seccompProfile": {"type": "RuntimeDefault"},
            },
            "volumes": [
                {"name": k, "emptyDir": {"medium": "Memory", "sizeLimit": "512Mi"}}
                for k in mounts
            ],
        },
    }


def validate(pod, expected, uid):
    meta = pod["metadata"]
    require(
        meta["uid"] == uid
        and meta["generation"] == 1
        and not meta.get("deletionTimestamp")
    )
    require(all(meta[k] == v for k, v in expected["metadata"].items()))
    spec = copy.deepcopy(pod["spec"])
    require(spec.pop("serviceAccount", "default") == "default")
    require(
        spec.pop("priority", 0) == 0
        and spec.pop("preemptionPolicy", "PreemptLowerPriority")
        == "PreemptLowerPriority"
    )
    spec.pop("nodeName", None)
    for toleration in spec.pop("tolerations", []):
        require(
            toleration["key"]
            in ("node.kubernetes.io/not-ready", "node.kubernetes.io/unreachable")
        )
        require(
            toleration
            == {
                "key": toleration["key"],
                "operator": "Exists",
                "effect": "NoExecute",
                "tolerationSeconds": 300,
            }
        )
    require(spec == expected["spec"])
    return classify(pod["status"])


def isolated(items):
    # Require exactly one policy, selecting every Pod, with no additive grants.
    (policy,) = items
    spec = policy["spec"]
    require(
        policy["metadata"]["namespace"] == NS
        and not policy["metadata"].get("deletionTimestamp")
    )
    require(
        spec["podSelector"] == {}
        and sorted(spec["policyTypes"]) == ["Egress", "Ingress"]
    )
    require(not spec.get("ingress") and not spec.get("egress"))
