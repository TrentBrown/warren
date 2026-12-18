"""Evaluate the rendered expressions offline with cel-python 0.5.0."""

import json
import sys
from copy import deepcopy

from celpy import Environment, celtypes, json_to_cel

fixture = json.load(sys.stdin)
(policy,) = (
    item["spec"]
    for item in fixture["items"]
    if item["kind"] == "ValidatingAdmissionPolicy"
)
pod = fixture["pod"]
# The API defaults these fields before validating admission.
pod["spec"].update(serviceAccountName="default", dnsPolicy="ClusterFirst")
env = Environment()
checks = [env.program(env.compile(row["expression"])) for row in policy["validations"]]
variables = {
    var["name"]: env.program(env.compile(var["expression"]))
    for var in policy["variables"]
}
caller = "system:serviceaccount:warren-dev:warren"


def accepts(obj, username=caller):
    context = {
        "object": json_to_cel(obj),
        "request": json_to_cel(
            {"operation": "CREATE", "userInfo": {"username": username}}
        ),
    }
    context["variables"] = celtypes.MapType(
        {
            celtypes.StringType(key): program.evaluate(context)
            for key, program in variables.items()
        }
    )
    return all(check.evaluate(context) for check in checks)


if not accepts(pod) or accepts(pod, "other"):
    sys.exit("Unexpected admission for the standard pod or identity")

changes = [
    ("containers", {"image": "other"}),
    ("containers", {"env": [{"name": "WARREN_API_URL", "value": "other"}]}),
    ("containers", {"env": [{"name": "ANTHROPIC_API_KEY", "value": "other"}]}),
    ("initContainers", {"env": [{"name": "WARREN_REPO_URL", "value": "other"}]}),
    ("initContainers", {"image": "other"}),
    ("containers", {"args": ["other"]}),
    ("initContainers", {"command": ["other"]}),
    ("containers", {"envFrom": [{"secretRef": {"name": "other"}}]}),
    ("containers", {"env": [{"name": "EXTRA", "value": "other"}]}),
    ("containers", {"volumeMounts": [{"name": "workspace", "mountPath": "/app"}]}),
    ("containers", {"lifecycle": {"postStart": {"exec": {"command": ["other"]}}}}),
    ("spec", {"automountServiceAccountToken": True}),
    ("spec", {"volumes": [{"name": "workspace", "secret": {"secretName": "other"}}]}),
    ("spec", {"ephemeralContainers": [{"name": "other"}]}),
]
for target, change in changes:
    mutated = deepcopy(pod)
    spec = mutated["spec"]
    container = spec if target == "spec" else spec[target][0]
    if "env" in change:
        container["env"].extend(change["env"])
    else:
        container.update(change)
    if accepts(mutated):
        sys.exit(f"Unexpected admission for {target} {list(change)}")
print(
    "Offline admission expressions passed for a Warren pod and rejected invalid variants"
)
