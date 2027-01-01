"""Confirm an empty kubectl read against the pinned API before releasing capacity."""

import base64
import hashlib
import http.client
import os
import re
import ssl
from pathlib import Path
from urllib.parse import urlsplit

from exercise import read_json
from observations import absence_status
from offline.lab_http import LabRequest, exchange
from qualification_profile import NS, private
from wire import Refused, require


def client_context(settings, credentials):
    # verify_config already restricted the configuration to a single cluster,
    # a dedicated CA and a token or embedded certificate pair.
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    ctx.hostname_checks_common_name = False
    ca = base64.b64decode(settings["certificate-authority-data"], validate=True)
    ctx.load_verify_locations(cadata=ca.decode("ascii"))
    headers = {"Accept": "application/json"}
    if "token" in credentials:
        token = credentials["token"]
        require(re.fullmatch(r"[!-~]+", token))
        headers["Authorization"] = "Bearer " + token
    else:
        # Do not materialize the private key in a named temporary file.
        fd = os.memfd_create("driver-tls", os.MFD_CLOEXEC)
        with os.fdopen(fd, "wb") as pem:
            os.fchmod(fd, 0o600)
            for key in ("client-certificate-data", "client-key-data"):
                pem.write(base64.b64decode(credentials[key], validate=True) + b"\n")
            pem.flush()
            ctx.load_cert_chain(f"/proc/self/fd/{fd}", password=b"")
    return ctx, headers


def confirm_absent(profile, job):
    try:
        _read_absence(profile, job)
    except (http.client.HTTPException, OSError, ValueError) as exc:
        raise Refused("Pod absence unverified") from exc


def _read_absence(profile, job):
    require(re.fullmatch(r"agent-[0-9a-f]{32}", job))
    raw = private(Path(profile["kubeconfig"]))
    require(hashlib.sha256(raw).hexdigest() == profile["sha256"])
    config = read_json(raw)
    (cluster,) = config["clusters"]
    (user,) = config["users"]
    settings = cluster["cluster"]
    endpoint = urlsplit(settings["server"])
    require(endpoint.scheme == "https" and endpoint.hostname and endpoint.port != 0)
    ctx, headers = client_context(settings, user["user"])
    conn = http.client.HTTPSConnection(
        endpoint.hostname, endpoint.port, context=ctx, timeout=7
    )
    path = f"/api/v1/namespaces/{NS}/pods/{job}"
    code, record = exchange(
        conn, LabRequest("GET", path, None, headers), limit=65536, allow_chunks=True
    )
    absence_status(code, record, "pods", job)
