"""Exercise the complete readback transport with disposable loopback identities."""

import base64
import hashlib
import json
import ssl
import subprocess
import sys
import tempfile
import threading
import unittest
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from pod_receipt import confirm_absent
from qualification_profile import NS, verify_config
from test_uks_profile import JOB
from wire import Refused


def certificate(root, name):
    key = root / (name + ".key")
    cert = root / (name + ".pem")
    args = [
        "openssl",
        "req",
        "-newkey",
        "ec",
        "-pkeyopt",
        "ec_paramgen_curve:prime256v1",
        "-noenc",
        "-x509",
        "-days",
        "1",
        "-subj",
        "/CN=" + name,
        "-keyout",
        key,
        "-out",
        cert,
    ]
    if name == "server":
        args.extend(["-addext", "subjectAltName=IP:127.0.0.1"])
    subprocess.run(args, check=True, capture_output=True, timeout=10)
    return cert, key


def encoded(path):
    return base64.b64encode(path.read_bytes()).decode("ascii")


class PodHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.server.requests.append(
            (
                self.path,
                self.headers.get("Authorization"),
                self.connection.getpeercert(binary_form=True),
            )
        )
        raw = json.dumps(
            {
                "apiVersion": "v1",
                "kind": "Status",
                "metadata": {},
                "code": 404,
                "reason": "NotFound",
                "message": f'pods "{JOB}" not found',
                "details": {"kind": "pods", "name": JOB},
                "status": "Failure",
            }
        ).encode()
        self.send_response(404)
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def log_message(self, *args):
        pass


class PodTLS(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.cert, self.key = certificate(self.root, "server")
        self.client, self.private_key = certificate(self.root, "driver")

    @contextmanager
    def api(self, *, mutual=False):
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(self.cert, self.key)
        if mutual:
            ctx.load_verify_locations(cafile=self.client)
            ctx.verify_mode = ssl.CERT_REQUIRED
        with HTTPServer(("127.0.0.1", 0), PodHandler) as server:
            server.requests = []
            server.socket = ctx.wrap_socket(server.socket, server_side=True)
            thread = threading.Thread(target=server.serve_forever, args=(0.01,))
            thread.start()
            try:
                yield server
            finally:
                server.shutdown()
                thread.join(2)
                self.assertFalse(thread.is_alive())

    def profile(self, server, credentials, ca=None):
        settings = {
            "server": f"https://127.0.0.1:{server.server_port}",
            "certificate-authority-data": encoded(ca or self.cert),
        }
        raw = json.dumps(
            {
                "contexts": [
                    {
                        "name": "offline",
                        "context": {"cluster": "stub", "user": "driver"},
                    }
                ],
                "clusters": [{"name": "stub", "cluster": settings}],
                "users": [{"name": "driver", "user": credentials}],
            }
        ).encode()
        path = self.root / "fixture.json"
        path.write_bytes(raw)
        path.chmod(0o600)
        result = {
            "kubeconfig": str(path),
            "sha256": hashlib.sha256(raw).hexdigest(),
            "context": "offline",
        }
        verify_config(result)
        return result

    def test_bearer(self):
        with self.api() as server:
            confirm_absent(self.profile(server, {"token": "fixture-only"}), JOB)
            self.assertEqual(
                server.requests,
                [(f"/api/v1/namespaces/{NS}/pods/{JOB}", "Bearer fixture-only", None)],
            )

    def test_embedded_pair(self):
        with self.api(mutual=True) as server:
            profile = self.profile(
                server,
                {
                    "client-certificate-data": encoded(self.client),
                    "client-key-data": encoded(self.private_key),
                },
            )
            before = set(self.root.iterdir())
            confirm_absent(profile, JOB)
            self.assertEqual(set(self.root.iterdir()), before)
            self.assertEqual(
                server.requests,
                [
                    (
                        f"/api/v1/namespaces/{NS}/pods/{JOB}",
                        None,
                        ssl.PEM_cert_to_DER_cert(self.client.read_text()),
                    )
                ],
            )

    def test_untrusted_server(self):
        with self.api() as server:
            with self.assertRaises(Refused):
                confirm_absent(
                    self.profile(server, {"token": "fixture-only"}, ca=self.client), JOB
                )
            self.assertEqual(server.requests, [])

    def test_config_replaced(self):
        with self.api() as server:
            profile = self.profile(server, {"token": "fixture-only"})
            self.profile(server, {"token": "other-fixture"})
            with self.assertRaises(Refused):
                confirm_absent(profile, JOB)
            self.assertEqual(server.requests, [])


if __name__ == "__main__":
    unittest.main()
