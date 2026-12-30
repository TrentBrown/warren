"""Positive evidence for the pinned, scheduler-free Kubernetes API lab only."""

from lab_requests import request
from observations import Observations, absence_status
from pod_response import DEFAULTS, same_json
from pull_admission import DRIVER
from wire import require


class Absent:
    """Only a matching core/v1 Pod NotFound response proves absence."""

    def __init__(self, name):
        self.name = name

    def current(self):
        code, reply = request("GET", "pods/" + self.name, DRIVER)
        absence_status(code, reply, "pods", self.name)


class Unscheduled(Observations):
    """The pinned API returns the full unbound Pod even on DELETE."""

    def check(self, pod, expected):
        with self._validating():
            require(isinstance(pod, dict) and pod.get("kind") == "Pod")
            require(same_json(pod.get("spec"), expected["spec"] | DEFAULTS))
            require(
                same_json(
                    pod.get("status"), {"phase": "Pending", "qosClass": "Guaranteed"}
                )
            )

    def created(self, pod, expected, uid):
        self.check(pod, expected)
        return super().created(pod, expected, uid)

    def observe(self, pod, expected, uid, *, deleting=False):
        self.check(pod, expected)
        return super().observe(pod, expected, uid, deleting=deleting)

    def deleted(self, reply, expected, uid, state, *, receipt):
        self.check(reply, expected)
        return super().deleted(reply, expected, uid, state, receipt=receipt)
