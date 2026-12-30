"""Keep one continuous identity and termination record through verified absence."""

from pod_response import inspect_pod, same_json
from wire import require


def deletion_status(reply, resource, name, uid, *, legacy=False):
    """Validate the entire Status, including any optional legacy fields."""
    identity = {"name": name, "kind": resource, "uid": uid}
    success = {
        "kind": "Status",
        "apiVersion": "v1",
        "metadata": {},
        "status": "Success",
        "details": identity,
    }
    if legacy:
        # Older drivers can return just kind and status. Fill omissions
        # without dropping any supplied field, including unexpected ones.
        details = reply.get("details", {})
        require(isinstance(details, dict))
        success["code"] = 200
        identity["group"] = ""
        reply = {"apiVersion": "v1", "metadata": {}, "code": 200} | reply
        reply["details"] = identity | details
    require(same_json(reply, success))


class Observations:
    def __init__(self):
        self._last = None
        self.conflict = False

    @property
    def terminal(self):
        return self._last.terminal if self._last else None

    def created(self, pod, expected, uid):
        return self.observe(pod, expected, uid, creating=True)

    def deleted(self, reply, expected, uid, state, *, receipt):
        if receipt and isinstance(reply, dict) and reply.get("kind") == "Status":
            require(not self.conflict)
            self.conflict = True
            deletion_status(
                reply,
                "pods",
                expected["metadata"]["name"],
                uid,
                legacy="imagePullSecrets" not in expected["spec"],
            )
            self.conflict = False
            return
        self.observe(reply, expected, uid, deleting=True, required_state=state)

    def observe(
        self, pod, expected, uid, *, creating=False, deleting=False, required_state=None
    ):
        require(not self.conflict)
        # Latch before validation, including create and removal checks. Only
        # a fully validated observation can advance the assignment history.
        self.conflict = True
        current = inspect_pod(pod, expected, uid, creating=creating, deleting=deleting)
        if required_state is not None:
            require(current.result == required_state)
        last = self._last
        if last is not None:
            require(last.node is None or last.node == current.node)
            require(last.executor is None or last.executor == current.executor)
            require(last.deletion is None or last.deletion == current.deletion)
            require(last.terminal is None or last.terminal == current.terminal)
            require(last.phase != "Running" or current.phase != "Pending")
        self._last = current
        self.conflict = False
        return current.result
