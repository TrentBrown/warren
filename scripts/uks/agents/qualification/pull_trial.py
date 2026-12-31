"""Local-only pull lifecycle. No profile, cluster client, or credential input."""

from observations import Observations
from pull_admission import (
    NS,
    connect,
    pod_request,
)
from pull_lifecycle import PullLifecycle
from wire import Refused, require


class PullTrial(PullLifecycle):
    """Exercise UKS observation and removal using a synthetic transport only."""

    def __init__(self, image, owner, active, pods, store):
        self.bind_pull(owner, active, store)
        self.pods = pods
        self.p = {"image": image}
        self.uid = self.job = self.admission = None
        self.observed = Observations()

    def confirm_absent(self):
        require(self.pods.current() is None)

    def api(self, verb, kind, *args, body=None):
        # The fixture supplies API responses. No operation falls through to kubectl.
        if verb == "get" and kind == "networkpolicies.networking.k8s.io":
            return self.pods.network()
        if verb == "get" and kind == "pod":
            require(args[0] == self.job)
            return self.pods.read()
        if verb == "create" and kind == "-f":
            self.submitting(body)
            return self.pods.create(body)
        require(verb == "delete" and kind == "--raw")
        require(args[0] == f"/api/v1/namespaces/{NS}/pods/{self.job}")
        request = pod_request(self.job, "DELETE") | {
            "options": body,
            "oldObject": self.pods.current(),
        }
        # The deletion admission object is another observation of this
        # generation, even when the API later returns only a Status.
        require(self.observed.terminal is not None)
        self.observed.observe(request["oldObject"], self.expected, self.uid)
        self.policy.check(request, pod_uid=self.uid)
        return self.pods.delete(body["preconditions"]["uid"])

    def _command_args(self, action, uid):
        self.policy.check(
            connect(self.job, action, uid), pod_uid=uid, secret_uid=self.secret_uid
        )
        return self.pods.command(action, uid)

    def args(self, *args):
        raise Refused("No kubectl transport for the pull trial")
