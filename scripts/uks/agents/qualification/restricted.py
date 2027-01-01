"""Opt-in controller adapter. Never install an owner or grant access here."""

import re

from pull_admission import NS, UID, connect
from pull_lifecycle import PullLifecycle
from qualification_profile import same_json
from registry_inventory import IMAGE
from targets import Remote
from uks import UKS
from wire import require


class Restricted(PullLifecycle):
    """Require a trusted owner IPC peer and the controller's existing operator lock."""

    def __init__(self, path, owner, active, store):
        self.bind_pull(owner, active, store)
        UKS.__init__(self, path)
        require(self.p["image"] == IMAGE)

    def args(self, *args):
        return UKS.args(self, *args)

    def api(self, verb, kind, *args, body=None):
        if verb == "get":
            require(body is None)
            require(
                (kind == "networkpolicies.networking.k8s.io" and args == ("-o", "json"))
                or (
                    kind == "pod"
                    and self.job
                    and args == (self.job, "--ignore-not-found", "-o", "json")
                )
            )
        elif verb == "create":
            require(kind == "-f" and args == ("-", "-o", "json") and not self.closing)
            self.submitting(body)
        else:
            require(
                verb == "delete"
                and kind == "--raw"
                and args == (f"/api/v1/namespaces/{NS}/pods/{self.job}", "-f", "-")
            )
            require(
                self.uid
                and re.fullmatch(UID, self.uid)
                and self.observed.terminal is not None
            )
            require(
                same_json(
                    body,
                    {
                        "kind": "DeleteOptions",
                        "apiVersion": "v1",
                        "preconditions": {"uid": self.uid},
                    },
                )
            )
            self.check_owner()
            require(self.state() in ("succeeded", "failed"))
        return UKS.api(self, verb, kind, *args, body=body)

    def _command_args(self, action, uid):
        require(uid and uid == self.uid and not self.closing)
        self.check_owner()
        self.policy.check(
            connect(self.job, action, uid), pod_uid=self.uid, secret_uid=self.secret_uid
        )
        return UKS._command_args(self, action, uid)


class RestrictedRemote(Remote):
    """Controller-only injection. No Pod arguments or user-selected secret names."""

    def __init__(self, path, owner, store, *, verify_reader):
        from creation import CreationFence

        CreationFence.__init__(self)
        require(callable(verify_reader))
        self.verify_reader = verify_reader
        self.worker = Restricted(path, owner, lambda: self.active(), store)
        self.p = self.worker.p

    def create(self, job):
        self.check_creation(job)
        # Only the trusted owner sees the credential. Demand a fresh exact pin
        # before starting the durable create sequence, then check cancellation.
        require(self.verify_reader() == IMAGE)
        return super().create(job)
