"""Read retained exercise evidence only. Never authorize a launch or reconnect."""

import hashlib
import json
import re

from wire import require

RESTORED = b"Verified restored locked inventory"
PROGRESS = (
    b"PASS baseline host inventory and six resource watches",
    b"PASS ten additional admission and permission watches before opening quotas",
)


def verify_completion(outcome, read):
    """Check the launcher and durable result before auditing Git and inventory."""
    require(outcome.returncode == 0)
    lines = outcome.stdout.splitlines()
    require(lines in ([RESTORED], [*PROGRESS, RESTORED]))
    for name in ("withdrawn", "restored", "local-complete"):
        require(read(name) is True)
    require(read("reservation-held") is None)
    result = read("delivery")
    require(isinstance(result, dict))
    require(type(result["check_exit"]) is int and result["check_exit"] == 0)
    require(result["browser_checks"] == ["turn", "independent"])
    require(result["job"] == read("attempt-2-closed")["job"])


def canonical(record):
    return json.dumps(
        record, sort_keys=True, separators=(",", ":"), allow_nan=False
    ).encode()


# These records belong only to the approved one-use scripted exercise. The
# ordinary profile requires continuous isolation and must never inherit this set.
SCRIPTED_CHECKS = {
    "signed_private_image",
    "node_pull_verified",
    "restricted_admission",
    "scripted_fixture_only",
    "local_node_ingress_accepted",
    "managed_exec_recording_unverified",
    "continuous_api_watches_and_sampled_policy",
}


def verify_policy(trace):
    require(trace["scope"] == "scripted-fixture")
    require(trace["namespace"] == "warren-qualification")
    require(trace["ingress"] == "node-local-only" and trace["egress"] == "deny-all")
    require(trace["exceptions"] == ["local-host"])
    require(trace["mutation"] is False and trace["execRecording"] == "unverified")
    require(trace["observed"] == ["created", "absent"])
    require(type(trace["samples"]) is int and trace["samples"] >= 2)
    require(re.fullmatch("containerd://[a-f0-9]{64}", trace["container"]))
    versions = trace["initialVersion"], trace["finalVersion"]
    require(
        all(isinstance(v, str) and v for v in versions) and versions[0] != versions[1]
    )


def verify_closed(read, index, receipt):
    """Use the sealed trace after retirement. Admission remains a live-only check."""
    require(type(index) is int and 0 <= index < 3)
    key = f"attempt-{index}"
    require(read(key)["probe"] is (index < 2))
    closed = read(key + "-closed")
    trace = read(key + "-sealed")
    require(closed["trace"] == hashlib.sha256(canonical(trace)).hexdigest())
    require(closed["job"] == trace["job"] == receipt["job"])
    require(closed["node"] == trace["node"])
    require(closed["nonce"] == receipt["nonce"])
    for field in ("pod", "secret", "image"):
        require(trace[field] == receipt[field])
    require(read("removed-" + receipt["job"]) == receipt)
    require(trace["lifecycle"] == ["created", "ready", "completed", "absent"])
    require(type(trace["exit"]) is int and trace["exit"] == 0)
    require(trace["secretAbsent"] is True and trace["gaps"] == [])
    require(trace["pull"] == "Pulled")
    verify_policy(trace)
    return trace["node"]


def verify_delivery(read, receipt, report):
    result = read("delivery")
    fields = {"job", "commit", "base", "tree", "check_exit", "browser_checks"}
    require(set(result) == fields and receipt["job"] == result["job"])
    require(type(result["check_exit"]) is int and result["check_exit"] == 0)
    require(result["browser_checks"] == ["turn", "independent"])
    proof = report.get("proof")
    require(type(proof) is dict)
    calls = proof.get("calls")
    require(type(calls) is list and len(calls) == 4)
    require(all(type(c) is str and re.fullmatch("call_[0-9a-f]{24}", c) for c in calls))
    require(len(set(calls)) == 4)
    events = (
        "requested reserved ready attached opening opened sending started completed "
        "detached checking checked removing removed delivered"
    )
    # Reconstruct the entire successful remote report from its independent
    # inputs. Only the four opaque call IDs originate in the proof itself.
    expected = result | {
        "branch": "refs/heads/warren/" + receipt["job"],
        "untrusted_report": "",
        "image": receipt["image"],
        "consent": True,
        "transport_closed": True,
        "operator_checks": dict.fromkeys(SCRIPTED_CHECKS, True),
        "proof": {"uid": receipt["pod"], "calls": calls},
        "decisions": ["CLOSED", "RELEASE"],
        "events": events.split(),
    }
    require(canonical(report) == canonical(expected))
