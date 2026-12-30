"""Exercise the actual owner with an isolated synthetic Kubernetes transport."""

import copy

from owner_transport import PATH, Owner
from pull_admission import PULL_NAME
from pull_owner import synthetic_secret
from wire import require

SECRET_UID = "badcafe0-dead-4000-b000-000000000001"


def not_found():
    return {
        "kind": "Status",
        "apiVersion": "v1",
        "metadata": {},
        "status": "Failure",
        "message": f'secrets "{PULL_NAME}" not found',
        "reason": "NotFound",
        "details": {"name": PULL_NAME, "kind": "secrets"},
        "code": 404,
    }


class FixtureOwner:
    def __init__(self, *, conflict_at=None, change=None):
        self.record = None
        self.deleted = False
        self.reads = 0
        self.conflict_at, self.change = conflict_at, change

    def request(self, method, path, body=None):
        if method == "POST":
            require(path == "secrets" and self.record is None)
            self.record = copy.deepcopy(body)
            self.record["metadata"]["uid"] = SECRET_UID
            return 201, copy.deepcopy(self.record)
        require(path == PATH)
        if method == "GET":
            if self.record is not None:
                return 200, copy.deepcopy(self.record)
            if self.deleted:
                self.reads += 1
                if self.reads == self.conflict_at:
                    return 404, not_found() | self.change
            return 404, not_found()
        require(method == "DELETE" and self.record is not None)
        require(body["preconditions"] == {"uid": SECRET_UID})
        self.record = None
        self.deleted = True
        return 200, {
            "kind": "Status",
            "apiVersion": "v1",
            "metadata": {},
            "status": "Success",
            "details": {"name": PULL_NAME, "kind": "secrets", "uid": SECRET_UID},
        }

    def create(self, policy):
        self.owner = Owner(policy, self.request, synthetic_secret(policy.job))
        return self.owner.create()

    def uid(self):
        return self.owner.uid()

    def verify(self, policy, uid):
        require(policy == self.owner.policy)
        return self.owner.verify(uid)

    def delete(self, policy, uid):
        require(policy == self.owner.policy)
        return self.owner.delete(uid)
