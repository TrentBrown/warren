"""Well-formed deviations that must be rejected by the worker policy."""

from pull_admission import PULL_NAME, pull_manifest
from restricted import IMAGE
from test_uks_profile import JOB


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
