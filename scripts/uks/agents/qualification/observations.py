"""Keep one continuous identity and termination record through verified absence."""

import copy

from qualification_profile import same_json, validate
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
        self.node = None
        self.executor = None
        self.running = False
        self.terminal = None
        self.deletion = None
        self.conflict = False

    def created(self, pod, expected, uid):
        # Only subsequent observations may contain a scheduler binding.
        require("nodeName" not in pod["spec"])
        return self.observe(pod, expected, uid)

    def deleted(self, reply, expected, uid, state, *, receipt):
        if receipt and reply.get("kind") == "Status":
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
        require(self.observe(reply, expected, uid, deleting=True) == state)

    def observe(self, pod, expected, uid, *, deleting=False):
        require(not self.conflict)
        # Any exception during validation permanently closes the exec path.
        self.conflict = True
        record = copy.deepcopy(pod)
        meta = record["metadata"]
        require(record["kind"] == "Pod" and record["apiVersion"] == "v1")
        require(type(meta["generation"]) is int)
        if deleting and meta.get("deletionTimestamp"):
            self.deleting(meta)
        else:
            require(self.deletion is None and "deletionGracePeriodSeconds" not in meta)
        pull = "imagePullSecrets" in expected["spec"]
        if deleting or pull:
            # A Pod receipt cannot carry Status fields alongside its own state.
            require(set(record) == {"apiVersion", "kind", "metadata", "spec", "status"})
        if pull:
            # Only API bookkeeping may accompany the opted-in trial's labels.
            # Graceful deletion fields are checked separately above.
            allowed = {
                "name",
                "namespace",
                "labels",
                "uid",
                "generation",
                "creationTimestamp",
                "managedFields",
                "resourceVersion",
            }
            if deleting and self.deletion is not None:
                allowed.add("deletionGracePeriodSeconds")
            require(set(meta) <= allowed)
        result = validate(record, expected, uid)
        node = record["spec"].get("nodeName")
        if self.node is not None:
            require(node == self.node)
        elif node is not None:
            require(isinstance(node, str) and node.strip())
            self.node = node
        require(self.node or result == "pending")
        status = record["status"]
        if status["phase"] == "Running":
            self.running = True
        elif status["phase"] == "Pending":
            require(not self.running)
        self.check_executor(status)
        self.check_exit(record, result)
        self.conflict = False
        return result

    def deleting(self, meta):
        generation = meta["generation"]
        stamp = meta.pop("deletionTimestamp")
        require(isinstance(stamp, str) and stamp)
        grace = meta.get("deletionGracePeriodSeconds")
        if grace is not None:
            require(type(grace) is int and 0 <= grace <= 10)
        if meta["generation"] == 2:
            # Kubernetes BeforeDelete advances generation for graceful deletion.
            require(grace is not None)
            meta["generation"] = 1
        if self.deletion is not None:
            require(self.deletion == (generation, stamp, grace))
        self.deletion = (generation, stamp, grace)

    def check_executor(self, status):
        entries = status.get("containerStatuses", [])
        if not entries:
            require(self.executor is None)
            return
        entry = entries[0]
        identity = entry.get("containerID")
        if not identity:
            require(self.executor is None and "waiting" in entry["state"])
            return
        require(isinstance(identity, str) and identity.strip())
        observed = (identity, entry.get("imageID"), entry.get("image"))
        if self.executor is not None:
            require(observed == self.executor)
        self.executor = observed
        terminated = entry["state"].get("terminated", {})
        require(terminated.get("containerID", identity) == identity)

    def check_exit(self, record, result):
        if result not in ("failed", "succeeded"):
            require(self.terminal is None)
            return
        status = record["status"]
        exit_info = status["containerStatuses"][0]["state"]["terminated"]
        sample = (status["phase"], status.get("reason"), exit_info)
        if self.terminal is not None:
            require(same_json(sample, self.terminal))
        self.terminal = sample
