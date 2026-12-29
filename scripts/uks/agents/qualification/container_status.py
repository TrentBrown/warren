"""Accept only consistent phase, exit and restart evidence for the sole executor."""

from wire import require


def check_pod(status):
    # The approved manifest has one executor and no secondary containers.
    # Validate Pod-wide evidence before even the empty Pending fast path.
    for field in ("initContainerStatuses", "ephemeralContainerStatuses"):
        require(status.get(field, []) == [])
    if status["phase"] in ("Pending", "Running"):
        require(status.get("reason", "") == "")
    conditions = status.get("conditions", [])
    require(isinstance(conditions, list))
    for condition in conditions:
        if condition["type"] == "DisruptionTarget":
            require(condition["status"] == "False")


def classify(status):
    check_pod(status)
    entries = status.get("containerStatuses", [])
    phase = status["phase"]
    require(isinstance(entries, list) and len(entries) <= 1)
    if phase == "Pending" and not entries:
        return "pending"
    (entry,) = entries
    require(entry["name"] == "executor" and not entry.get("lastState"))
    require(type(entry["restartCount"]) is int and entry["restartCount"] == 0)
    (kind,) = entry["state"]
    evidence = entry["state"][kind]
    require(isinstance(evidence, dict))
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
