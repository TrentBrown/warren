"""Validate one full Pod response before the driver credits any lifecycle state."""

import json
import re
from dataclasses import dataclass
from datetime import date

from container_status import classify
from wire import Refused, require

DEFAULTS = {
    "priority": 0,
    "preemptionPolicy": "PreemptLowerPriority",
    "serviceAccount": "default",
    "tolerations": [
        {
            "key": "node.kubernetes.io/" + key,
            "operator": "Exists",
            "effect": "NoExecute",
            "tolerationSeconds": 300,
        }
        for key in ("not-ready", "unreachable")
    ],
}


def same_json(actual, expected):
    # JSON equality must distinguish booleans from numbers.
    return json.dumps(actual, sort_keys=True) == json.dumps(expected, sort_keys=True)


@dataclass(frozen=True)
class PodObservation:
    node: str | None
    phase: str
    executor: tuple | None
    terminal: str | None
    deletion: tuple | None
    result: str
    exit_detail: str | None = None


def deletion_time(stamp):
    # ISO parsing alone permits alternate separators and normalizes some
    # invalid offsets. Require an explicit RFC 3339 wire shape first.
    require(isinstance(stamp, str))
    require(
        re.fullmatch(
            r"\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?"
            r"(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)",
            stamp,
            re.ASCII,
        )
    )
    date.fromisoformat(stamp[:10])  # Validate month lengths and leap years.
    return stamp  # Keep exact deletion evidence across subsequent reads.


# Only a private operator release supplies verified per-node values.
NODE_TOPOLOGY = {}
TOPOLOGY_KEYS = ("topology.kubernetes.io/region", "topology.kubernetes.io/zone")


def verify_node_topology(node):
    m = node["metadata"]
    require(m["name"] in NODE_TOPOLOGY)
    pin = NODE_TOPOLOGY[m["name"]]
    require(set(pin) == set(TOPOLOGY_KEYS))
    require(all(isinstance(pin[k], str) and pin[k] for k in TOPOLOGY_KEYS))
    require(all(m["labels"].get(k) == pin[k] for k in TOPOLOGY_KEYS))


def check_pod_labels(labels, expected, node):
    if same_json(labels, expected):
        return
    require(isinstance(node, str) and node in NODE_TOPOLOGY)
    pin = NODE_TOPOLOGY[node]
    require(set(pin) == set(TOPOLOGY_KEYS) and not set(expected).intersection(pin))
    require(same_json(labels, expected | pin))


def check_metadata(meta, expected, uid, deleting, node=None):
    # The two manifests differ only in the spec. The API may supply the
    # same bookkeeping fields on either one.
    allowed = {
        "uid",
        "generation",
        "creationTimestamp",
        "managedFields",
        "resourceVersion",
    }
    if deleting and "deletionTimestamp" in meta:
        allowed.update(("deletionTimestamp", "deletionGracePeriodSeconds"))
    require(isinstance(meta, dict) and set(meta) <= set(expected) | allowed)
    require(
        meta["uid"] == uid
        and all(same_json(meta[k], v) for k, v in expected.items() if k != "labels")
    )
    check_pod_labels(meta["labels"], expected["labels"], node)
    generation = meta["generation"]
    require(type(generation) is int)
    if "deletionTimestamp" not in meta:
        require(generation == 1)
        return None
    stamp = deletion_time(meta["deletionTimestamp"])
    grace = meta.get("deletionGracePeriodSeconds")
    if "deletionGracePeriodSeconds" in meta:
        require(type(grace) is int and 0 <= grace <= 10)
    # Kubernetes can increment generation once during graceful deletion.
    require(generation == 1 or (generation == 2 and grace is not None))
    return generation, stamp, grace


def check_spec(spec, expected, creating):
    require(isinstance(spec, dict))
    spec = spec.copy()
    node = None
    if "nodeName" in spec:
        node = spec.pop("nodeName")
        require(not creating and isinstance(node, str) and node.strip())
    for key, default in DEFAULTS.items():
        if key in spec:
            require(same_json(spec.pop(key), default))
    require(same_json(spec, expected))
    return node


def executor_identity(status):
    entries = status.get("containerStatuses", [])
    if not entries:
        return None
    entry = entries[0]
    identity = entry.get("containerID")
    if not identity:
        require("waiting" in entry["state"])
        return None
    require(isinstance(identity, str) and identity.strip())
    terminated = entry["state"].get("terminated", {})
    require(terminated.get("containerID", identity) == identity)
    return identity, entry.get("imageID"), entry.get("image")


def inspect_pod(pod, expected, uid, *, creating=False, deleting=False):
    """All paths use the same envelope, identity, placement and status rules."""
    try:
        require(isinstance(pod, dict))
        require(set(pod) == {"apiVersion", "kind", "metadata", "spec", "status"})
        require(pod["kind"] == "Pod" and pod["apiVersion"] == "v1")
        metadata = pod["metadata"]
        node = check_spec(pod["spec"], expected["spec"], creating)
        deletion = check_metadata(metadata, expected["metadata"], uid, deleting, node)
        status = pod["status"]
        result = classify(
            status, assigned=node is not None, generation=metadata["generation"]
        )
        executor = executor_identity(status)
        terminal = None
        if result in ("failed", "succeeded"):
            exit_info = status["containerStatuses"][0]["state"]["terminated"]
            terminal = json.dumps(
                [status["phase"], status.get("reason"), exit_info], sort_keys=True
            )
        return PodObservation(
            node,
            status["phase"],
            executor,
            terminal,
            deletion,
            result,
            json.dumps(
                status["containerStatuses"][0]["state"]["terminated"], sort_keys=True
            )
            if result in ("succeeded", "failed", "exiting")
            else None,
        )
    except (KeyError, TypeError, ValueError, AttributeError, IndexError):
        raise Refused("Malformed Pod response") from None


def validate(pod, expected, uid):
    return inspect_pod(pod, expected, uid).result
