"""Keep one continuous identity and termination record through verified absence."""

import copy

from qualification_profile import same_json, validate
from wire import require


def deletion_status(reply, resource, name, uid):
    """A Status is evidence only for the exact core object being removed."""
    require(
        same_json(
            reply,
            {
                "kind": "Status",
                "apiVersion": "v1",
                "metadata": {},
                "status": "Success",
                "details": {"name": name, "kind": resource, "uid": uid},
            },
        )
    )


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
            if "imagePullSecrets" in expected["spec"]:
                deletion_status(reply, "pods", expected["metadata"]["name"], uid)
            else:
                # Older transports can omit details. Never accept a
                # contradictory identity when the server provides one.
                require(reply["status"] == "Success")
                details = reply.get("details", {})
                require(isinstance(details, dict))
                for key, value in {
                    "uid": uid,
                    "name": expected["metadata"]["name"],
                    "kind": "pods",
                    "group": "",
                }.items():
                    require(details.get(key, value) == value)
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
        if "imagePullSecrets" in expected["spec"]:
            # Only API bookkeeping may accompany the opted-in trial's labels.
            # Graceful deletion fields are checked separately above.
            require(set(record) == {"apiVersion", "kind", "metadata", "spec", "status"})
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
