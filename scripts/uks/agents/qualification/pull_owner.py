"""Synthetic pull owner for isolated tests. Return only identity metadata."""

import base64
import json
import re
from uuid import uuid4

from pull_admission import NS, OWNER, PULL_NAME, UID
from qualification_profile import same_json
from wire import require


def encoded(data):
    return base64.b64encode(data).decode("ascii")


def synthetic_secret(job):
    # The only credential source in this trial. Never use a real registry host.
    auth = encoded(b"fixture:synthetic-only")
    config = {"auths": {"registry.invalid": {"auth": auth}}}
    return {
        "apiVersion": "v1",
        "kind": "Secret",
        "metadata": {
            "namespace": NS,
            "name": PULL_NAME,
            "labels": {"warren.io/qualification": job},
        },
        "immutable": True,
        "type": "kubernetes.io/dockerconfigjson",
        "data": {".dockerconfigjson": encoded(json.dumps(config).encode())},
    }


class SyntheticOwner:
    """In-memory namespace with one immutable slot. Only return identity metadata."""

    def __init__(self):
        self._secret = None

    def create(self, policy):
        require(self._secret is None)
        obj = synthetic_secret(policy.job)
        policy.check(self.request("CREATE") | {"object": obj})
        obj["metadata"]["uid"] = str(uuid4())
        self._secret = obj
        return self.uid()

    def request(self, operation):
        return {
            "operation": operation,
            "userInfo": {"username": OWNER},
            "resource": {"group": "", "version": "v1", "resource": "secrets"},
            "namespace": NS,
            "name": PULL_NAME,
        }

    def uid(self):
        if self._secret is None:
            return None
        uid = self._secret["metadata"].get("uid")
        require(isinstance(uid, str) and re.fullmatch(UID, uid))
        return uid

    def verify(self, policy, uid):
        # Compare within the owner so the controller never receives Secret data.
        require(self.uid() == uid)
        expected = synthetic_secret(policy.job)
        expected["metadata"]["uid"] = uid
        require(same_json(self._secret, expected))

    def delete(self, policy, uid):
        require(self.uid() == uid)
        meta = self._secret["metadata"]
        require(meta["labels"] == {"warren.io/qualification": policy.job})
        policy.check(
            self.request("DELETE")
            | {
                "oldObject": {"metadata": meta},
                "options": {"preconditions": {"uid": uid}},
            },
            secret_uid=self.uid(),
        )
        self._secret = None
        return uid
