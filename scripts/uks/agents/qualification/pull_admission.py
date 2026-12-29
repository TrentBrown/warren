"""Offline admission contract for a single qualification job. No API client."""

import json
import re
from dataclasses import dataclass

from qualification_profile import ENTRY, NS, manifest
from wire import Refused, require

PULL_NAME = "warren-qualification-pull"
DRIVER = "fixture.invalid:driver"
OWNER = "fixture.invalid:pull-owner"
UID = r"[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}"


def same(actual, expected):
    # JSON equality must distinguish booleans from numbers.
    return json.dumps(actual, sort_keys=True) == json.dumps(expected, sort_keys=True)


def pull_manifest(job, image):
    pod = manifest(job, image)
    pod["spec"]["imagePullSecrets"] = [{"name": PULL_NAME}]
    return pod


def pod_request(job, operation):
    return {
        "operation": operation,
        "resource": {"group": "", "version": "v1", "resource": "pods"},
        "namespace": NS,
        "name": job,
        "userInfo": {"username": DRIVER},
    }


def connect(job, action, uid):
    return pod_request(job, "CONNECT") | {
        "subResource": "exec",
        "object": {
            "container": "executor",
            "command": [*ENTRY, action, uid],
            "stdin": True,
            "stdout": True,
            "stderr": True,
        },
    }


@dataclass(frozen=True)
class Admission:
    """The ticket comes from the trusted controller, never from the request."""

    job: str
    image: str

    def __post_init__(self):
        require(re.fullmatch(r"agent-[a-f0-9]{32}", self.job))
        require(
            re.fullmatch(
                r"ghcr\.io/[a-z0-9_-]+/[a-z0-9_-]+@sha256:[0-9a-f]{64}", self.image
            )
        )

    def check(self, request, *, secret_uid=None, pod_uid=None):
        """Reject every operation outside the two fixture principals' allowlist."""
        try:
            self._authorize(request, secret_uid, pod_uid)
        except (KeyError, IndexError, TypeError, ValueError):
            raise Refused("Malformed admission request") from None

    def _authorize(self, request, secret_uid, pod_uid):
        require(request["namespace"] == NS)
        require(request.get("dryRun", False) is False)
        kind = request["resource"]["resource"]
        require(kind in ("pods", "secrets"))
        require(request["resource"] == {"group": "", "version": "v1", "resource": kind})
        secret = kind == "secrets"
        require(request["userInfo"]["username"] == (OWNER if secret else DRIVER))
        name = PULL_NAME if secret else self.job
        require(request["name"] == name)
        uid = secret_uid if secret else pod_uid
        if request["operation"] == "CONNECT":
            require(not secret and request.get("subResource") == "exec")
            require(secret_uid and re.fullmatch(UID, secret_uid))
            self.exec_options(request["object"], pod_uid)
            return
        require(request.get("subResource", "") == "")
        if request["operation"] == "DELETE":
            require(uid and re.fullmatch(UID, uid))
            meta = request["oldObject"]["metadata"]
            require(
                meta["uid"] == uid and meta["name"] == name and meta["namespace"] == NS
            )
            require(request["options"]["preconditions"] == {"uid": uid})
            return
        require(request["operation"] == "CREATE" and uid is None)
        if secret:
            require(pod_uid is None)
            self.secret(request["object"])
        else:
            require(secret_uid and re.fullmatch(UID, secret_uid))
            # Match the entire submitted shape, including metadata and all nested
            # fields. The post-admission controller checks API defaults separately.
            require(same(request["object"], pull_manifest(self.job, self.image)))

    def secret(self, obj):
        require(
            set(obj) == {"apiVersion", "kind", "metadata", "type", "immutable", "data"}
        )
        require(obj["apiVersion"] == "v1" and obj["kind"] == "Secret")
        require(
            obj["type"] == "kubernetes.io/dockerconfigjson" and obj["immutable"] is True
        )
        require(
            obj["metadata"]
            == {
                "name": PULL_NAME,
                "namespace": NS,
                "labels": {"warren.io/qualification": self.job},
            }
        )
        # Data is opaque to admission. Only the separate owner builds the fixture.
        require(
            isinstance(obj["data"], dict) and set(obj["data"]) == {".dockerconfigjson"}
        )
        value = obj["data"][".dockerconfigjson"]
        require(isinstance(value, str) and 0 < len(value) <= 8192)

    def exec_options(self, obj, uid):
        require(uid and re.fullmatch(UID, uid))
        require(isinstance(obj["command"], list) and len(obj["command"]) == 5)
        require(obj["container"] == "executor" and obj.get("tty", False) is False)
        require(
            set(obj)
            <= {
                "apiVersion",
                "kind",
                "container",
                "stdin",
                "stdout",
                "stderr",
                "tty",
                "command",
            }
        )
        require(
            obj.get("kind", "PodExecOptions") == "PodExecOptions"
            and obj.get("apiVersion", "v1") == "v1"
        )
        action = obj["command"][-2]
        require(action in ("serve", "check", "stop"))
        require(obj["command"] == [*ENTRY, action, uid])
        require(obj.get("stdin", False) is True and obj.get("stdout", False) is True)
        require(obj.get("stderr", False) is True)
