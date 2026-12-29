"""Offline qualification admission tests. No credentials or network."""

import copy
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from pull_admission import (
    DRIVER,
    MAX_ENCODED,
    PULL_NAME,
    Admission,
    connect,
    pod_request,
    pull_manifest,
)
from pull_owner import SyntheticOwner, synthetic_secret
from qualification_profile import ENTRY, manifest
from test_uks_profile import IMAGE, JOB, UID
from wire import Refused

SECRET_UID = "00000000-0000-0000-0000-000000000002"


class PullAdmission(unittest.TestCase):
    def setUp(self):
        self.policy = Admission(JOB, IMAGE)
        self.pod = pull_manifest(JOB, IMAGE)
        self.request = pod_request(JOB, "CREATE") | {"object": self.pod}

    def deny(self, request, **kwargs):
        with self.assertRaises(Refused):
            self.policy.check(request, **kwargs)

    def test_one_fixed_reference(self):
        self.policy.check(self.request, secret_uid=SECRET_UID)
        spec = copy.deepcopy(self.pod["spec"])
        self.assertEqual(spec.pop("imagePullSecrets"), [{"name": PULL_NAME}])
        self.assertEqual(spec, manifest(JOB, IMAGE)["spec"])
        self.deny(self.request)
        self.deny(self.request, secret_uid=SECRET_UID, pod_uid=UID)
        for change in (
            {"userInfo": {"username": "other"}},
            {"namespace": "other"},
            {"name": JOB + "1"},
            {"operation": "UPDATE"},
            {"resource": {"group": "apps", "version": "v1", "resource": "deployments"}},
            {"subResource": "ephemeralcontainers"},
            {"dryRun": True},
            {"object": manifest(JOB, IMAGE)},
        ):
            self.deny(self.request | change, secret_uid=SECRET_UID)

    def test_reject_all_alternate_secret_paths(self):
        spec = self.pod["spec"]
        secret = {"secretName": PULL_NAME}
        for change in (
            {"imagePullSecrets": []},
            {"imagePullSecrets": [{"name": "other"}]},
            {"imagePullSecrets": spec["imagePullSecrets"] * 2},
            {"volumes": [{"name": "work", "secret": secret}, *spec["volumes"][1:]]},
            {
                "volumes": [
                    {
                        "name": "work",
                        "projected": {"sources": [{"secret": {"name": PULL_NAME}}]},
                    }
                ]
            },
            {"automountServiceAccountToken": True},
            {"automountServiceAccountToken": 0},
            {"serviceAccountName": "other"},
            {"nodeName": "preselected"},
            {"initContainers": spec["containers"]},
            {"ephemeralContainers": spec["containers"]},
            {"containers": spec["containers"] * 2},
        ):
            obj = self.pod | {"spec": spec | change}
            self.deny(self.request | {"object": obj}, secret_uid=SECRET_UID)
        (worker,) = spec["containers"]
        for change in (
            {"image": IMAGE[:-1] + "b"},
            {"imagePullPolicy": "IfNotPresent"},
            {"envFrom": [{"secretRef": {"name": PULL_NAME}}]},
            {
                "env": [
                    *worker["env"],
                    {
                        "name": "X",
                        "valueFrom": {"secretKeyRef": {"name": PULL_NAME, "key": "k"}},
                    },
                ]
            },
            {"command": ["sh"]},
            {"args": ["sh"]},
            {"securityContext": {"privileged": True}},
        ):
            obj = self.pod | {"spec": spec | {"containers": [worker | change]}}
            self.deny(self.request | {"object": obj}, secret_uid=SECRET_UID)

    def test_only_owner_can_stage_immutable_secret(self):
        owner = SyntheticOwner()
        obj = synthetic_secret(JOB)
        req = owner.request("CREATE") | {"object": obj}
        self.policy.check(req)
        self.deny(req, secret_uid=SECRET_UID)
        for n in (MAX_ENCODED, MAX_ENCODED + 4):
            body = obj | {"data": {".dockerconfigjson": "A" * n}}
            check = self.policy.check if n == MAX_ENCODED else self.deny
            check(req | {"object": body})
        self.deny(req, pod_uid=UID)
        self.deny(req | {"userInfo": {"username": DRIVER}})
        self.deny(req | {"operation": "UPDATE"})
        for change in (
            {"immutable": False},
            {"type": "Opaque"},
            {"data": {"other": "x"}},
            {"stringData": {}},
            {"metadata": obj["metadata"] | {"name": "wrong"}},
            {"metadata": obj["metadata"] | {"labels": {}}},
        ):
            self.deny(req | {"object": obj | change})
        uid = owner.create(self.policy)
        with self.assertRaises(Refused):
            owner.create(self.policy)
        with self.assertRaises(Refused):
            owner.delete(self.policy, SECRET_UID)
        self.assertEqual(owner.uid(), uid)

    def test_exec_is_bound_to_one_uid_and_three_commands(self):
        bound = {"secret_uid": SECRET_UID, "pod_uid": UID}
        for action in ("serve", "check", "stop"):
            self.policy.check(connect(JOB, action, UID), **bound)
        req = connect(JOB, "check", UID)
        self.deny(req, secret_uid=SECRET_UID)
        self.deny(req, pod_uid=UID)
        for sub in ("portforward", "attach", "proxy", "log"):
            self.deny(req | {"subResource": sub}, **bound)
        for change in (
            {"command": []},
            {"command": [*ENTRY, "check", SECRET_UID]},
            {"command": [*ENTRY, "observe", UID]},
            {"command": ["sh"]},
            {"tty": True},
            {"container": "other"},
            {"command": [*ENTRY, "check", UID, "extra"]},
        ):
            self.deny(req | {"object": req["object"] | change}, **bound)

    def test_deletion_needs_matching_object_and_precondition(self):
        req = pod_request(JOB, "DELETE") | {
            "oldObject": {"metadata": self.pod["metadata"] | {"uid": UID}},
            "options": {"preconditions": {"uid": UID}},
        }
        self.policy.check(req, pod_uid=UID)
        self.deny(req, pod_uid=SECRET_UID)
        for opts in ({}, {"preconditions": {"uid": SECRET_UID}}):
            self.deny(req | {"options": opts}, pod_uid=UID)


if __name__ == "__main__":
    unittest.main()
