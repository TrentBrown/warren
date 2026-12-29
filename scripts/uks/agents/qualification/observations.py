"""Keep one continuous identity and termination record through verified absence."""

import copy

from qualification_profile import validate
from wire import require


class Observations:
    def __init__(self):
        self.node = None
        self.terminal = None
        self.deletion = None
        self.conflict = False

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
        result = validate(record, expected, uid)
        node = record["spec"].get("nodeName")
        if self.node is not None:
            require(node == self.node)
        elif node is not None:
            require(isinstance(node, str) and node.strip())
            self.node = node
        require(self.node or result == "pending")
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

    def check_exit(self, record, result):
        if result not in ("failed", "succeeded"):
            require(self.terminal is None)
            return
        status = record["status"]
        exit_info = status["containerStatuses"][0]["state"]["terminated"]
        sample = (status["phase"], exit_info["exitCode"], exit_info.get("signal", 0))
        if self.terminal is not None:
            require(sample == self.terminal)
        self.terminal = sample
