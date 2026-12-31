"""Temporary identities and namespace permissions for the isolated API lab."""

import base64
import hashlib
import json
import subprocess as sp
from pathlib import Path

from codex_controller import PROFILE
from lab_requests import request
from pull_admission import DRIVER, NS, OWNER, PULL_NAME
from restricted import IMAGE
from wire import require


def reserve(db, job):
    db.db.execute(
        "INSERT INTO sessions(id,project,repo,provider,state) VALUES(?,?,?,'codex','pending')",
        (job, db.project, db.repo),
    )
    db.reserve(job, {"codex": 2, "total": 2}, PROFILE)


def cert(name, user):
    for argv in [
        [
            "req",
            "-new",
            "-newkey",
            "rsa:2048",
            "-nodes",
            "-keyout",
            name + ".key",
            "-subj",
            "/CN=" + user,
            "-out",
            name + ".req",
        ],
        [
            "x509",
            "-req",
            "-in",
            name + ".req",
            "-CA",
            "lab.crt",
            "-CAkey",
            "sa.key",
            "-CAcreateserial",
            "-days",
            "1",
            "-out",
            name + ".crt",
        ],
    ]:
        sp.run(["openssl", *argv], check=True, capture_output=True)


def config():
    def enc(path):
        return base64.b64encode(Path(path).read_bytes()).decode()

    cfg = {
        "apiVersion": "v1",
        "kind": "Config",
        "current-context": "lab",
        "contexts": [{"name": "lab", "context": {"cluster": "lab", "user": "driver"}}],
        "clusters": [
            {
                "name": "lab",
                "cluster": {
                    "server": "https://127.0.0.1:6443",
                    "certificate-authority-data": enc("lab.crt"),
                },
            }
        ],
        "users": [
            {
                "name": "driver",
                "user": {
                    "client-certificate-data": enc("driver.crt"),
                    "client-key-data": enc("driver.key"),
                },
            }
        ],
    }
    raw = json.dumps(cfg).encode()
    path = Path("/tmp/restricted.json")
    with path.open("xb") as f:
        f.write(raw)
    return {
        "sha256": hashlib.sha256(raw).hexdigest(),
        "kubeconfig": str(path),
        "context": "lab",
        "image": IMAGE,
    }


def setup(k):
    cert("driver", DRIVER)
    cert("owner", OWNER)
    for role, user, resource, name in [
        ("read-pull", OWNER, "secrets", PULL_NAME),
        ("deny-check", DRIVER, "networkpolicies.networking.k8s.io", None),
    ]:
        k(
            "create",
            "role",
            role,
            "--verb=" + ("get" if name else "list"),
            "--resource=" + resource,
            "-n",
            NS,
            *(["--resource-name=" + name] if name else []),
        )
        k("create", "rolebinding", role, "--role=" + role, "--user=" + user, "-n", NS)
    k(
        "create",
        "-f",
        "-",
        obj={
            "apiVersion": "networking.k8s.io/v1",
            "kind": "NetworkPolicy",
            "metadata": {"namespace": NS, "name": "isolated"},
            "spec": {"podSelector": {}, "policyTypes": ["Ingress", "Egress"]},
        },
    )
    for path, user in [
        ("secrets", OWNER),
        ("secrets/other", OWNER),
        ("pods", OWNER),
        ("secrets/" + PULL_NAME, DRIVER),
    ]:
        require(request("GET", path, user)[0] == 403)
