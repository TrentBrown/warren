"""Keep one continuous identity and termination record through verified absence."""

from contextlib import contextmanager

from pod_response import inspect_pod, same_json
from wire import require


def absence_status(code, reply, resource, name):
    """Bind a core/v1 NotFound response to the exact requested resource."""
    require(type(code) is int and code == 404)
    expected = {
        "kind": "Status",
        "apiVersion": "v1",
        "metadata": {},
        "status": "Failure",
        "message": f'{resource} "{name}" not found',
        "reason": "NotFound",
        "details": {"name": name, "kind": resource},
        "code": 404,
    }
    require(same_json(reply, expected))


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
        self._creation_verified = False
        self.conflict = False

    @property
    def terminal(self):
        return self._last.terminal if self._last else None

    @property
    def verified_exit(self):
        # A terminal GET alone cannot vouch for an unchecked create reply.
        return (
            self._creation_verified and not self.conflict and self.terminal is not None
        )

    @contextmanager
    def _validating(self):
        require(not self.conflict)
        # Any exception, including a failed lifecycle check, keeps the
        # conflict latched. A later clean response cannot erase it.
        self.conflict = True
        yield
        self.conflict = False

    def created(self, pod, expected, uid):
        with self._validating():
            result = self._record(inspect_pod(pod, expected, uid, creating=True))
            self._creation_verified = True
            return result

    def observe(self, pod, expected, uid, *, deleting=False):
        with self._validating():
            return self._record(inspect_pod(pod, expected, uid, deleting=deleting))

    def deleted(self, reply, expected, uid, state, *, receipt):
        with self._validating():
            if receipt and isinstance(reply, dict) and reply.get("kind") == "Status":
                deletion_status(
                    reply,
                    "pods",
                    expected["metadata"]["name"],
                    uid,
                    legacy="imagePullSecrets" not in expected["spec"],
                )
                return
            current = inspect_pod(reply, expected, uid, deleting=True)
            require(current.result == state)
            self._record(current)

    def _record(self, current):
        last = self._last
        if last is not None:
            require(last.node is None or last.node == current.node)
            require(last.executor is None or last.executor == current.executor)
            require(last.deletion is None or last.deletion == current.deletion)
            require(last.terminal is None or last.terminal == current.terminal)
            require(last.exit_detail is None or last.exit_detail == current.exit_detail)
            require(last.phase != "Running" or current.phase != "Pending")
        self._last = current
        return current.result
