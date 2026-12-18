"""Evaluate the rendered expressions offline with cel-python 0.5.0."""

import json
import re
import sys
from copy import deepcopy

if len(sys.argv) == 1:
    from celpy import Environment, celtypes, json_to_cel
else:
    sys.exit("Policy check accepts no arguments")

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


def can_create(items):
    (role,) = (item for item in items if item["kind"] == "Role")
    (quota,) = (item for item in items if item["kind"] == "ResourceQuota")
    hard = quota["spec"]["hard"]
    return hard["pods"] == hard["count/pods"] == "1" and any(
        "create" in rule["verbs"] and "pods" in rule["resources"]
        for rule in role["rules"]
    )


def apply_fixture_patch():
    # Decode only this constant subset. Kubernetes must still type-check the
    # Object constructors and server dry-run both policies before opening.
    (mutation,) = (
        item["spec"]
        for item in fixture["items"]
        if item["kind"] == "MutatingAdmissionPolicy"
    )
    expression = mutation["mutations"][0]["jsonPatch"]["expression"]
    text = re.sub(r"(?:JSONPatch|Object[.a-zA-Z]+)\{", "{", expression)
    patches = json.loads(re.sub(r"([,{])([a-zA-Z]+):", r'\1"\2":', text))
    for patch in patches:
        obj = pod
        *parts, key = patch["path"].strip("/").split("/")
        for part in parts:
            obj = obj[int(part)] if isinstance(obj, list) else obj[part]
        if patch["op"] == "add" and key == "-":
            obj.append(patch["value"])
        elif patch["op"] == "replace" and key in obj:
            obj[key] = patch["value"]
        elif patch["op"] != "test" or obj[key] != patch["value"]:
            sys.exit("Unexpected patch or mismatched Warren input")


if can_create(fixture["items"]) or not can_create(fixture["enabled"]):
    sys.exit("Incorrect staged permission or quota")
if accepts(pod):
    sys.exit("Unmodified pod must fail without the retained origin")
apply_fixture_patch()
if pod["spec"]["initContainers"][0]["env"][3]["value"] != "/fixtures/warren.git":
    sys.exit("Unexpected fixture origin")
if not accepts(pod) or accepts(pod, "other"):
    sys.exit("Unexpected admission for the standard pod or identity")

for target, key, value in [
    ("initContainers", "WARREN_SEED_MANIFEST", "/other/seeds.json"),
    ("containers", "WARREN_RUN_ID", "run_other"),
    ("containers", "WARREN_BRANCH", "main"),
    ("initContainers", "WARREN_BRANCH", "unrelated"),
    ("containers", "GIT_AUTHOR_EMAIL", "other@example.invalid"),
]:
    mutated = deepcopy(pod)
    entries = mutated["spec"][target][0]["env"]
    next(entry for entry in entries if entry["name"] == key)["value"] = value
    if accepts(mutated):
        sys.exit(f"Unexpected admission for changed {key}")

changes = [
    ("initContainers", {"env": [{"name": "WARREN_API_TOKEN", "value": "wrong"}]}),
    ("initContainers", {"env": [{"name": "WARREN_API_URL", "value": "wrong"}]}),
    (
        "containers",
        {"env": [{"name": "WARREN_SEED_MANIFEST", "value": "/seeds/seeds.json"}]},
    ),
    ("containers", {"env": [{"name": "WARREN_REPO_URL", "value": "/wrong"}]}),
    ("initContainers", {"env": [pod["spec"]["containers"][0]["env"][0]]}),
    (
        "initContainers",
        {
            "volumeMounts": [
                m
                for m in pod["spec"]["initContainers"][0]["volumeMounts"]
                if m["name"] != "seeds"
            ]
        },
    ),
    ("containers", {"image": "other"}),
    (
        "containers",
        {
            "securityContext": {
                "runAsUser": 999,
                "allowPrivilegeEscalation": False,
                "capabilities": {"drop": ["ALL"]},
            }
        },
    ),
    ("spec", {"volumes": pod["spec"]["volumes"][:-1]}),
    ("containers", {"volumeMounts": pod["spec"]["containers"][0]["volumeMounts"][:-1]}),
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
