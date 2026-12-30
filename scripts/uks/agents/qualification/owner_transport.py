"""Secret handling is confined to the owner process. No credentials cross the driver interface."""

import re

from observations import absence_status, deletion_status
from pull_admission import PULL_NAME, UID
from qualification_profile import same_json
from wire import require

PATH = "secrets/" + PULL_NAME


class Owner:
    def __init__(self, policy, request, expected):
        self.policy, self.request, self.expected = policy, request, expected
        policy.secret(expected)

    def match(self, obj):
        require(type(obj) is dict and type(obj.get("metadata")) is dict)
        meta = dict(obj["metadata"])
        uid = meta.pop("uid")
        require(type(uid) is str and re.fullmatch(UID, uid))
        for key in ("resourceVersion", "creationTimestamp", "managedFields"):
            meta.pop(key, None)
        require(same_json(obj | {"metadata": meta}, self.expected))
        return uid

    def uid(self):
        status, data = self.request("GET", PATH)
        if status == 404:
            absence_status(status, data, "secrets", PULL_NAME)
            return None
        require(type(status) is int and status == 200)
        return self.match(data)

    def create(self):
        require(self.uid() is None)
        code, data = self.request("POST", "secrets", self.expected)
        require(type(code) is int and code == 201)
        uid = self.match(data)
        self.verify(uid)
        return uid

    def verify(self, uid):
        require(uid and self.uid() == uid)
        return uid

    def delete(self, uid):
        self.verify(uid)
        code, reply = self.request(
            "DELETE",
            PATH,
            {
                "apiVersion": "v1",
                "kind": "DeleteOptions",
                "preconditions": {"uid": uid},
            },
        )
        require(type(code) is int and code == 200)
        deletion_status(reply, "secrets", PULL_NAME, uid)
        require(self.uid() is None)
        return uid
