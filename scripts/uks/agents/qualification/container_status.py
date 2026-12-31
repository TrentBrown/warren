"""Accept only consistent phase, exit and restart evidence for the sole executor."""

from wire import require

READINESS = ("Ready", "ContainersReady")
EXEC_SIGNALS = (*READINESS, "PodScheduled")


def check_generation(record, generation):
    # A missing or zero observation is unspecified. Independent observers
    # may lag the object's generation during graceful deletion.
    observed = record.get("observedGeneration", 0)
    require(type(observed) is int and 0 <= observed <= generation)


def pod_signals(status, generation):
    check_generation(status, generation)
    conditions = status.get("conditions", [])
    require(isinstance(conditions, list))
    signals = {}
    for condition in conditions:
        require(isinstance(condition, dict))
        check_generation(condition, generation)
        name, value = condition["type"], condition["status"]
        require(isinstance(name, str) and name and name == name.strip())
        require(name not in signals and value in ("True", "False", "Unknown"))
        signals[name] = value
    require(signals.get("DisruptionTarget", "False") == "False")
    return signals


def check_pod(status, assigned, generation):
    # The approved manifest has one executor and no secondary containers.
    # Validate Pod-wide evidence before even the empty Pending fast path.
    require(isinstance(status, dict))
    signals = pod_signals(status, generation)
    if not assigned:
        for name in (*EXEC_SIGNALS, "PodReadyToStartContainers"):
            require(signals.get(name) != "True")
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
    return signals


def terminal_result(status, signals, evidence):
    # Incompatible shutdown evidence is a conflict. A confirmed bad exit
    # still permits removal of this worker, but never publication.
    require(signals.get("PodScheduled", "True") == "True")
    for name in READINESS:
        require(signals.get(name, "False") == "False")
    code = evidence["exitCode"]
    signal = evidence.get("signal", 0)
    require(type(code) is int and type(signal) is int)
    clean = (
        status["phase"] == "Succeeded"
        and code == signal == 0
        and evidence.get("reason") == "Completed"
        and status.get("reason", "") in ("", "Completed")
    )
    return "succeeded" if clean else "failed"


def classify(status, *, assigned, generation):
    signals = check_pod(status, assigned, generation)
    entries = status.get("containerStatuses", [])
    phase = status["phase"]
    require(isinstance(entries, list) and len(entries) <= 1)
    if phase == "Pending" and not entries:
        return "pending"
    (entry,) = entries
    require(entry["name"] == "executor" and entry.get("lastState", {}) == {})
    require(type(entry["restartCount"]) is int and entry["restartCount"] == 0)
    require(isinstance(entry["state"], dict))
    (kind,) = entry["state"]
    evidence = entry["state"][kind]
    require(isinstance(evidence, dict))
    if not assigned:
        require(kind == "waiting" and not entry.get("containerID"))
        require(entry.get("started", False) is False)
    if kind == "waiting":
        require(phase == "Pending" and entry.get("ready", False) is False)
        return "pending"
    require(assigned and type(entry["ready"]) is bool)
    if phase in ("Succeeded", "Failed"):
        require(kind == "terminated" and not entry["ready"])
        return terminal_result(status, signals, evidence)
    if phase == "Running" and kind == "terminated":
        # Kubelet can delay the phase transition until resource teardown.
        # This permits waiting only. A matching final phase is still required.
        require(not entry["ready"] and entry.get("started", False) is False)
        require(
            entry.get("containerID") and entry.get("imageID") and entry.get("image")
        )
        terminal_result(status, signals, evidence)
        return "exiting"
    require(kind == "running" and phase in ("Pending", "Running"))
    if not entry["ready"]:
        return "pending"
    require(phase == "Running")
    # Readiness can change during startup or shutdown. Only an affirmative
    # executor and compatible Pod evidence authorize a fresh command.
    if any(signals.get(name, "True") != "True" for name in EXEC_SIGNALS):
        return "pending"
    return "ready"
