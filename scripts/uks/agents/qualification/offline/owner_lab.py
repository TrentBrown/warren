"""One action per isolated helper process, using an ephemeral client identity."""

import http.client
import json
import ssl
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(root), str(root.parent)]
from exercise import read_json
from owner_transport import Owner
from pull_admission import NS, Admission
from pull_owner import synthetic_secret
from restricted import IMAGE
from test_uks_profile import JOB
from wire import Refused, require


def read_reply(response):
    # This pinned, synthetic owner endpoint uses one fixed-length JSON body.
    # Only trust the receipt once HTTPResponse has consumed the entire frame.
    size = response.length
    require(type(size) is int and 0 < size <= 16384)
    require(response.headers.get_all("Content-Length") == [str(size)])
    require("Transfer-Encoding" not in response.headers and not response.chunked)
    require("Content-Encoding" not in response.headers)
    try:
        raw = response.read()
    except http.client.IncompleteRead:
        raise Refused("Incomplete owner response") from None
    require(len(raw) == size and response.length == 0)
    return read_json(raw)


def request(method, path, obj=None):
    ctx = ssl.create_default_context(cafile="lab.crt")
    ctx.load_cert_chain("owner.crt", "owner.key")
    conn = http.client.HTTPSConnection("127.0.0.1", 6443, timeout=5, context=ctx)
    try:
        conn.request(
            method,
            f"/api/v1/namespaces/{NS}/{path}",
            json.dumps(obj).encode() if obj else None,
            {"Content-Type": "application/json"},
        )
        response = conn.getresponse()
        return response.status, read_reply(response)
    finally:
        conn.close()


if __name__ == "__main__":
    require(str(root) == "/agents/qualification" and Path.cwd() == Path("/tmp"))
    action, uid = sys.argv[1:]
    owner = Owner(Admission(JOB, IMAGE), request, synthetic_secret(JOB))
    if action in ("create", "uid"):
        require(uid == "-")
        result = getattr(owner, action)()
    else:
        require(action in ("delete", "verify"))
        result = getattr(owner, action)(uid)
    print(result or "absent")
