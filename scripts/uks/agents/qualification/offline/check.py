"""Run only inside run.sh. No scheduler, kubelet, external network or host config."""

import json
import os
import subprocess
import sys
import time
from pathlib import Path

BASE = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(BASE), str(BASE.parent), str(BASE / "offline")]
import re

from exercise import read_json
from lab_pods import Absent, Unscheduled
from lab_requests import denied, request, wait_deny
from mutations import exec_path, invalid_pods
from observations import absence_status, deletion_status
from pull_admission import DRIVER, MAX_ENCODED, NS, OWNER, PULL_NAME, UID, pull_manifest
from pull_owner import encoded, synthetic_secret
from qualification_profile import ENTRY, same_json
from restricted import IMAGE
from test_uks_profile import JOB
from wire import require


def kubectl(*args, obj=None):
    return subprocess.check_output(
        ["kubectl", "--request-timeout=6s", *args],
        input=json.dumps(obj).encode() if obj else b"",
        timeout=10,
    )


def create(kind, name, **keys):
    return kubectl(
        "create",
        "-f",
        "-",
        obj={"apiVersion": "v1", "kind": kind, "metadata": {"name": name, **keys}},
    )


def main():
    require(os.environ.get("KUBECONFIG") == "/tmp/own" and os.getcwd() == "/tmp")
    require(Path(__file__).resolve() == Path("/agents/qualification/offline/check.py"))
    require(
        read_json(kubectl("config", "view", "-ojson"))["clusters"][0]["cluster"][
            "server"
        ]
        == "https://127.0.0.1:6443"
    )
    print(read_json(kubectl("get", "--raw", "/version"))["gitVersion"])
    create("Namespace", NS)
    for _ in range(50):
        if kubectl("get", "sa", "default", "--ignore-not-found", "-n", NS, "-oname"):
            break
        time.sleep(0.2)
    for user, kind, verbs in [
        (OWNER, "secrets", "create,delete"),
        (DRIVER, "pods,pods/exec", "create,delete,get"),
    ]:
        role = user.split(":")[-1]
        kubectl(
            "create", "role", role, "--verb=" + verbs, "--resource=" + kind, "-n", NS
        )
        kubectl(
            "create", "rolebinding", role, "--role=" + role, "--user=" + user, "-n", NS
        )
    from policy import policies

    schema = read_json(kubectl("get", "--raw", "/openapi/v2"))["definitions"]
    for policy, binding in policies(schema):
        kubectl("create", "-f", "-", obj=policy)
        kubectl("create", "-f", "-", obj=binding)
    for _ in range(40):
        items = read_json(kubectl("get", "validatingadmissionpolicies", "-ojson"))[
            "items"
        ]
        if len(items) == 4 and all(
            x.get("status", {}).get("observedGeneration") == 1 for x in items
        ):
            break
        time.sleep(0.3)
    else:
        raise RuntimeError("Missing CEL type check")
    for x in items:
        warnings = x["status"]["typeChecking"].get("expressionWarnings", [])
        print(x["metadata"]["name"], "type warnings", len(warnings), flush=True)
        require(not warnings)
    from slot_lab import run
    from slot_setup import setup

    # Both scenarios check Secret absence with the same named owner grant.
    setup(kubectl)
    test_api()
    run()


def check_secret():
    # Kubernetes CEL sees base64 text. Test exactly at and one byte over.
    body = synthetic_secret(JOB)
    for extra in (1, 0):
        body["data"][".dockerconfigjson"] = encoded(
            b"{}".ljust(MAX_ENCODED // 4 * 3 + extra)
        )
        code, data = request("POST", "secrets", OWNER, body)
        if extra:
            denied((code, data), "fixture-pull")
    require(code == 201)
    meta = data["metadata"].copy()
    require(re.fullmatch(UID, meta.pop("uid")))
    for field in ("resourceVersion", "creationTimestamp", "managedFields"):
        meta.pop(field, None)
    require(same_json(body, data | {"metadata": meta}))
    return data


def test_api():
    pod = pull_manifest(JOB, IMAGE)
    # Status type checking can finish before the binding is effective.
    for path, user, body, rule in [
        ("pods", DRIVER, pod, "fixture-worker"),
        ("secrets", OWNER, synthetic_secret(JOB), "fixture-pull"),
    ]:
        wait_deny(path + "?dryRun=All", user, body, rule)
    for bad in [
        synthetic_secret(JOB) | {"immutable": False},
        synthetic_secret("other"),
    ]:
        denied(request("POST", "secrets", OWNER, bad), "fixture-pull")
    s = check_secret()
    for path in ("secrets", "secrets/" + PULL_NAME):
        require(request("GET", path, DRIVER)[0] == 403)
    require(request("POST", "pods", OWNER, pod)[0] == 403)
    for count, obj in enumerate(invalid_pods(), 1):
        denied(request("POST", "pods", DRIVER, obj), "fixture-worker")
    code, actual = request("POST", "pods", DRIVER, pod)
    require(code == 201)
    uid = actual["metadata"]["uid"]
    require(re.fullmatch(UID, uid))
    observations = Unscheduled()
    require(observations.created(actual, pod, uid) == "pending")
    print("Rejected Pod mutations", count, "and accepted defaulted Pod")
    wait_deny(exec_path(["probe"]), DRIVER, None, "fixture-exec")
    denied(request("POST", exec_path(["other"]), DRIVER), "fixture-exec")
    for action in ("serve", "check", "stop"):
        code, data = request("POST", exec_path([*ENTRY, action, uid]), DRIVER)
        require(
            code == 400 and "does not have a host assigned" in data["message"],
            str(data.get("message", ""))[:300],
        )
    for path, item, user in [
        ("pods/" + JOB, actual, DRIVER),
        ("secrets/" + PULL_NAME, s, OWNER),
    ]:
        options = {"kind": "DeleteOptions", "apiVersion": "v1"}
        denied(
            request("DELETE", path, user, options),
            "fixture-worker" if user == DRIVER else "fixture-pull",
        )
        options["preconditions"] = {"uid": item["metadata"]["uid"]}
        code, reply = request("DELETE", path, user, options)
        require(code == 200)
        if user == DRIVER:
            observations.deleted(reply, pod, uid, "pending", receipt=True)
            Absent(JOB).current()
        else:
            deletion_status(reply, "secrets", PULL_NAME, s["metadata"]["uid"])
            status, data = request("GET", path, OWNER)
            absence_status(status, data, "secrets", PULL_NAME)
    print("PASS native admission, RBAC, exec admission and UID removal")


if __name__ == "__main__":
    main()
