"""Accept only consistent phase, exit and restart evidence for the sole executor."""

from wire import require


def check_pod(status, assigned):
    # The approved manifest has one executor and no secondary containers.
    # Validate Pod-wide evidence before even the empty Pending fast path.
    require(isinstance(status, dict))
    if not assigned:
        # A running but unready executor also maps to "pending". Determine
        # placement from the raw evidence before making that projection.
        require(status["phase"] == "Pending")
        require(
            not any(
                status.get(key)
                for key in (
                    "startTime",
                    "hostIP",
                    "hostIPs",
                    "podIP",
                    "podIPs",
                )
            )
        )
    for field in ("initContainerStatuses", "ephemeralContainerStatuses"):
        require(status.get(field, []) == [])
    if status["phase"] in ("Pending", "Running"):
        require(status.get("reason", "") == "")
    conditions = status.get("conditions", [])
    require(isinstance(conditions, list))
    for condition in conditions:
        if not assigned and condition["type"] in (
            "PodScheduled",
            "Ready",
            "ContainersReady",
            "PodReadyToStartContainers",
        ):
            require(condition["status"] in ("False", "Unknown"))
        if condition["type"] == "DisruptionTarget":
            require(condition["status"] == "False")


def classify(status, *, assigned):
    check_pod(status, assigned)
    entries = status.get("containerStatuses", [])
    phase = status["phase"]
    require(isinstance(entries, list) and len(entries) <= 1)
    if phase == "Pending" and not entries:
        return "pending"
    (entry,) = entries
    require(entry["name"] == "executor" and not entry.get("lastState"))
    require(type(entry["restartCount"]) is int and entry["restartCount"] == 0)
    require(isinstance(entry["state"], dict))
    (kind,) = entry["state"]
    evidence = entry["state"][kind]
    require(isinstance(evidence, dict))
    if not assigned:
        require(kind == "waiting" and not entry.get("containerID"))
        require(entry.get("started", False) is False)
    if phase == "Pending":
        require(kind in ("waiting", "running") and entry.get("ready", False) is False)
        return "pending"
    if phase in ("Succeeded", "Failed"):
        require(kind == "terminated" and entry.get("ready", False) is False)
        code = evidence["exitCode"]
        signal = evidence.get("signal", 0)
        require(type(code) is int and type(signal) is int)
        clean = (
            phase == "Succeeded"
            and code == signal == 0
            and evidence.get("reason") == "Completed"
            and status.get("reason", "") in ("", "Completed")
        )
        return "succeeded" if clean else "failed"
    require(phase == "Running" and kind == "running" and type(entry["ready"]) is bool)
    return "ready" if entry["ready"] else "pending"
