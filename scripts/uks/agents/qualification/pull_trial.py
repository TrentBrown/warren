"""Local-only pull lifecycle. No profile, cluster client, or credential input."""

import base64
import json
import re
from uuid import uuid4

from observations import Observations
from pull_admission import (
    NS,
    OWNER,
    PULL_NAME,
    UID,
    Admission,
    connect,
    pod_request,
    pull_manifest,
)
from pull_recovery import Journal
from uks import UKS
from wire import Refused, require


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
        require(self._secret == expected)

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


class PullTrial(UKS):
    """Exercise UKS observation and removal using a synthetic transport only."""

    pod_manifest = staticmethod(pull_manifest)

    def __init__(self, image, owner, active, pods, store):
        self.store = store
        self.pods = pods
        self.owner, self.active = owner, active
        self.policy = None
        self.p = {"image": image}
        self.uid = self.job = self.admission = None
        self.observed = Observations()
        self.secret_uid = None
        self.started = self.closing = self.conflict = False

    def api(self, verb, kind, *args, body=None):
        # The fixture supplies API responses. No operation falls through to kubectl.
        if verb == "get" and kind == "networkpolicies.networking.k8s.io":
            return self.pods.network()
        if verb == "get" and kind == "pod":
            require(args[0] == self.job)
            return self.pods.read()
        if verb == "create" and kind == "-f":
            request = pod_request(self.job, "CREATE") | {"object": body}
            self.check_owner()
            self.policy.check(request, secret_uid=self.secret_uid)
            require(self.active())
            self.journal.move("ready", "submitted")
            require(self.active())
            return self.pods.create(body)
        require(verb == "delete" and kind == "--raw")
        require(args[0] == f"/api/v1/namespaces/{NS}/pods/{self.job}")
        request = pod_request(self.job, "DELETE") | {
            "options": body,
            "oldObject": self.pods.current(),
        }
        self.policy.check(request, pod_uid=self.uid)
        return self.pods.delete(body["preconditions"]["uid"])

    def command(self, action):
        uid = self.identity()
        self.policy.check(
            connect(self.job, action, uid), pod_uid=uid, secret_uid=self.secret_uid
        )
        return self.pods.command(action, uid)

    def args(self, *args):
        raise Refused("No kubectl transport for the pull trial")

    def check_owner(self):
        require(not self.conflict and self.secret_uid)
        self.conflict = True
        self.owner.verify(self.policy, self.secret_uid)
        self.conflict = False

    def release(self):
        # No retry or adoption after an ambiguous receipt. The ledger holds
        # capacity unless both removal paths independently prove absence.
        require(not self.conflict)
        self.journal.release(self.owner, self.secret_uid)

    def create(self, job, *, before_send=None):
        require(not self.started and callable(before_send))
        self.policy = Admission(job, self.p["image"])
        self.started = True

        def stage():
            # Mark the attempt before the first potential external side effect.
            before_send()
            self.journal = Journal(self.store, self.policy)
            self.journal.begin()
            uid = self.owner.create(self.policy)
            require(isinstance(uid, str) and re.fullmatch(UID, uid))
            self.journal.move("staging", "ready", secret=uid)
            self.secret_uid = uid
            self.guard()
            self.check_owner()
            require(self.active())

        try:
            return super().create(job, before_send=stage)
        except BaseException:
            if self.secret_uid:
                self.closing = True
                self.release()
            raise

    def identity(self):
        require(not self.closing)
        self.check_owner()
        uid = super().identity()
        self.check_owner()
        return uid

    def remove(self, uid):
        require(not self.closing and uid and uid == self.uid)
        try:
            clean = super().remove(uid)
            self.journal.move("submitted", "removed", pod=uid)
            return clean
        finally:
            self.closing = True
            self.release()
