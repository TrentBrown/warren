"""Generate one synthetic assignment's native CEL policies for the isolated lab."""

import json

from pull_admission import DRIVER, MAX_ENCODED, NS, OWNER, PULL_NAME, pull_manifest
from qualification_profile import ENTRY
from test_uks_profile import IMAGE, JOB
from wire import require

VERSION = "admissionregistration.k8s.io/v1"
DEFAULTS = {
    "priority": 0,
    "preemptionPolicy": "PreemptLowerPriority",
    "serviceAccount": "default",
}
TOLERATIONS = [
    {
        "key": "node.kubernetes.io/" + key,
        "operator": "Exists",
        "effect": "NoExecute",
        "tolerationSeconds": 300,
    }
    for key in ("not-ready", "unreachable")
]


def exact(schema, definition, path, value):
    """Compare the entire spec. Deny extra fields, including nested value sources."""
    if "$ref" in definition:
        definition = schema[definition["$ref"].split("/")[-1]]
    if isinstance(value, list):
        yield f"size({path}) == {len(value)}"
        for i, child in enumerate(value):
            yield from exact(schema, definition["items"], f"{path}[{i}]", child)
    elif isinstance(value, dict):
        if "properties" in definition:
            fields = definition["properties"]
            require(value.keys() <= fields.keys())
            for key in sorted(fields.keys() - value.keys()):
                parent = f"dyn({path})" if key == "overhead" else path
                yield f"!has({parent}.{key})"
            for key, child in value.items():
                # Kubernetes Quantity is not type-exposed by the 1.36 CEL schema.
                # Inspect only those leaves dynamically and exercise them on the API.
                parent = (
                    f"dyn({path})"
                    if key in ("requests", "limits", "sizeLimit")
                    else path
                )
                yield from exact(schema, fields[key], f"{parent}.{key}", child)
        else:
            require("additionalProperties" in definition)
            yield f"size({path}) == {len(value)}"
            for key, child in value.items():
                yield f"{path}[{json.dumps(key)}] == {json.dumps(child)}"
    else:
        yield f"{path} == {json.dumps(value)}"


def resources(name, kinds, expressions):
    match = {
        "namespaceSelector": {"matchLabels": {"kubernetes.io/metadata.name": NS}},
        "resourceRules": [
            {
                "apiGroups": [""],
                "apiVersions": ["v1"],
                "operations": ["*"],
                "resources": kinds,
            }
        ],
    }
    policy = {
        "apiVersion": VERSION,
        "kind": "ValidatingAdmissionPolicy",
        "metadata": {"name": name},
        "spec": {
            "failurePolicy": "Fail",
            "matchConstraints": match,
            "validations": [
                {"expression": e, "message": name + " constraint " + str(i)}
                for i, e in enumerate(expressions)
            ],
        },
    }
    binding = {
        "apiVersion": VERSION,
        "kind": "ValidatingAdmissionPolicyBinding",
        "metadata": {"name": name},
        "spec": {"policyName": name, "validationActions": ["Deny"]},
    }
    return policy, binding


def main_rules(name, actor, checks):
    yield f'request.userInfo.username == "{actor}" && request.name == "{name}"'
    yield 'request.operation in ["CREATE","DELETE"] && !request.dryRun'
    yield (
        'request.operation != "DELETE" || (request.options.preconditions.uid == oldObject.metadata.uid'
        f' && oldObject.metadata.labels["warren.io/qualification"] == "{JOB}")'
    )
    yield (
        'request.operation != "CREATE" || (size(object.metadata.labels) == 1'
        f' && object.metadata.labels["warren.io/qualification"] == "{JOB}"'
        " && !has(object.metadata.finalizers) && !has(object.metadata.ownerReferences)"
        " && !has(object.metadata.annotations) && !has(object.metadata.generateName))"
    )
    # Keep each expression small and guarded against null objects on DELETE.
    fields = list(checks)
    for index in range(0, len(fields), 12):
        yield (
            'request.operation != "CREATE" || ('
            + " && ".join(fields[index : index + 12])
            + ")"
        )


def policies(schema):
    spec = pull_manifest(JOB, IMAGE)["spec"] | DEFAULTS | {"tolerations": TOLERATIONS}
    checks = exact(schema, schema["io.k8s.api.core.v1.PodSpec"], "object.spec", spec)
    yield resources("fixture-worker", ["pods"], main_rules(JOB, DRIVER, checks))
    yield resources(
        "fixture-pull",
        ["secrets"],
        main_rules(
            PULL_NAME,
            OWNER,
            [
                'object.type == "kubernetes.io/dockerconfigjson"',
                "object.immutable == true",
                "size(object.data) == 1",
                '".dockerconfigjson" in object.data',
                'size(object.data[".dockerconfigjson"]) > 0',
                f'size(object.data[".dockerconfigjson"]) <= {MAX_ENCODED}',
            ],
        ),
    )
    # The controller additionally checks the live Pod UID. CEL cannot read the
    # parent Pod on CONNECT. Permit only the three exact protocol commands.
    yield resources(
        "fixture-exec",
        ["pods/exec"],
        [
            f'request.operation == "CONNECT" && request.userInfo.username == "{DRIVER}" && request.name == "{JOB}"',
            'object.container == "executor" && object.stdin && object.stdout && object.stderr && (!has(object.tty) || !object.tty)',
            "size(object.command) == 5",
            *(f'object.command[{i}] == "{arg}"' for i, arg in enumerate(ENTRY)),
            'object.command[3] in ["serve","check","stop"]',
            'object.command[4].matches("^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$")',
        ],
    )
    yield resources(
        "fixture-subresources",
        ["pods/*"],
        [
            (
                '!has(request.subResource) || request.subResource == "" || request.subResource == "exec" || (request.subResource in ["binding","status"]'
                f' && !(request.userInfo.username in ["{DRIVER}","{OWNER}"]))'
            )
        ],
    )
