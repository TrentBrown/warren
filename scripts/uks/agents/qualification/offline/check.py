"""Run only inside run.sh. No scheduler, kubelet, external network or host config."""

import json
import os
import subprocess
import sys
import time
from pathlib import Path

BASE = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(BASE), str(BASE.parent), str(BASE / "offline")]
from pull_admission import DRIVER, NS, OWNER, PULL_NAME, pull_manifest
from pull_trial import synthetic_secret
from qualification_profile import ENTRY, validate
from test_uks_profile import IMAGE, JOB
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
        json.loads(kubectl("config", "view", "-ojson"))["clusters"][0]["cluster"][
            "server"
        ]
        == "https://127.0.0.1:6443"
    )
    print(json.loads(kubectl("get", "--raw", "/version"))["gitVersion"])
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

    schema = json.loads(kubectl("get", "--raw", "/openapi/v2"))["definitions"]
    for policy, binding in policies(schema):
        kubectl("create", "-f", "-", obj=policy)
        kubectl("create", "-f", "-", obj=binding)
    for _ in range(40):
        items = json.loads(kubectl("get", "validatingadmissionpolicies", "-ojson"))[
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
    test_api()


def request(method, path, user, body=None):
    import http.client
    import ssl

    context = ssl.create_default_context(cafile="lab.crt")
    context.load_cert_chain("client.crt", "client.key")
    client = http.client.HTTPSConnection("127.0.0.1", 6443, context=context, timeout=5)
    try:
        client.request(
            method,
            "/api/v1/namespaces/" + NS + "/" + path,
            json.dumps(body).encode() if body else None,
            {"Impersonate-User": user, "Content-Type": "application/json"},
        )
        res = client.getresponse()
        return res.status, json.loads(res.read())
    finally:
        client.close()


def denied(result, rule):
    code, data = result
    require(
        code in (403, 422) and f"ValidatingAdmissionPolicy '{rule}'" in data["message"],
        f"Expected {rule}, got {code} {data.get('message', '')[:360]}",
    )


def invalid_pods():
    for change in [
        {"imagePullSecrets": []},
        {"imagePullSecrets": [{"name": "other"}]},
        {"imagePullSecrets": [{"name": PULL_NAME}, {"name": "other"}]},
        {"automountServiceAccountToken": True},
        {"nodeName": "other"},
        {"hostNetwork": True},
    ]:
        pod = pull_manifest(JOB, IMAGE)
        pod["spec"].update(change)
        yield pod
    for change in [
        {"envFrom": [{"secretRef": {"name": PULL_NAME}}]},
        {
            "env": [
                {
                    "name": "OTHER",
                    "valueFrom": {"secretKeyRef": {"name": PULL_NAME, "key": "x"}},
                }
            ]
        },
        {"command": ["other"]},
        {"image": IMAGE[:-1] + "b"},
        {"args": ["other"]},
    ]:
        pod = pull_manifest(JOB, IMAGE)
        pod["spec"]["containers"][0].update(change)
        yield pod
    pod = pull_manifest(JOB, IMAGE)
    pod["spec"]["volumes"][0] = {"name": "work", "secret": {"secretName": PULL_NAME}}
    yield pod
    pod = pull_manifest(JOB, IMAGE)
    pod["spec"]["volumes"][1]["emptyDir"]["sizeLimit"] = "513Mi"
    yield pod
    pod = pull_manifest(JOB, IMAGE)
    for limit in ("requests", "limits"):
        pod["spec"]["containers"][0]["resources"][limit]["cpu"] = "2"
    yield pod
    pod = pull_manifest(JOB, IMAGE)
    pod["metadata"]["annotations"] = {"other": "x"}
    yield pod


def exec_path(command):
    from urllib.parse import urlencode

    return (
        "pods/"
        + JOB
        + "/exec?"
        + urlencode(
            {
                "container": "executor",
                "command": command,
                "stdin": "true",
                "stdout": "true",
                "stderr": "true",
            },
            doseq=True,
        )
    )


def test_api():
    pod = pull_manifest(JOB, IMAGE)
    # Status type checking can finish before the binding is effective.
    for path, user, body, rule in [
        ("pods", DRIVER, pod, "fixture-worker"),
        ("secrets", OWNER, synthetic_secret(JOB), "fixture-pull"),
    ]:
        for _ in range(50):
            result = request("POST", path + "?dryRun=All", user, body)
            if result[0] != 201:
                denied(result, rule)
                break
            time.sleep(0.2)
        else:
            raise RuntimeError("Missing admission denial")
    for bad in [
        synthetic_secret(JOB) | {"immutable": False},
        synthetic_secret("other"),
    ]:
        denied(request("POST", "secrets", OWNER, bad), "fixture-pull")
    code, s = request("POST", "secrets", OWNER, synthetic_secret(JOB))
    require(code == 201)
    for path in ("secrets", "secrets/" + PULL_NAME):
        require(request("GET", path, DRIVER)[0] == 403)
    require(request("POST", "pods", OWNER, pod)[0] == 403)
    for count, obj in enumerate(invalid_pods(), 1):
        denied(request("POST", "pods", DRIVER, obj), "fixture-worker")
    code, actual = request("POST", "pods", DRIVER, pod)
    require(code == 201)
    uid = actual["metadata"]["uid"]
    require(validate(actual, pod, uid) == "pending")
    print("Rejected Pod mutations", count, "and accepted defaulted Pod")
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
        require(request("DELETE", path, user, options)[0] == 200)
        require(not kubectl("get", path, "--ignore-not-found", "-n", NS, "-oname"))
    print("PASS native admission, RBAC, exec admission and UID removal")


if __name__ == "__main__":
    main()
