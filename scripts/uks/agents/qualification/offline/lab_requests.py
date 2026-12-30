"""Loopback transport for the unscheduled, disposable API lab."""

import json
import time

from exercise import read_json
from pull_admission import NS
from wire import require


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
        return res.status, read_json(res.read())
    finally:
        client.close()


def denied(result, rule):
    code, data = result
    require(
        code in (403, 422) and f"ValidatingAdmissionPolicy '{rule}'" in data["message"],
        f"Expected {rule}, got {code} {data.get('message', '')[:360]}",
    )


def wait_deny(path, user, body, rule):
    # Each binding propagates independently. The lab has no scheduler or
    # kubelet. Until exec policy activation a probe can only hit an unbound Pod.
    for _ in range(50):
        result = request("POST", path, user, body)
        code, data = result
        if body is None:
            pending = code == 400 and "does not have a host assigned" in data["message"]
        else:
            require(path.endswith("?dryRun=All"))
            pending = code == 201
        if not pending:
            denied(result, rule)
            return
        time.sleep(0.2)
    raise RuntimeError("Missing admission denial")
