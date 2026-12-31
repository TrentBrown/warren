"""An empty kubectl result is only a cue to ask for a named 404."""

import hashlib
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from delayed_exit_cases import Shutdown
from pull_fixtures import PullCase
from qualification_profile import NS
from test_startup_readiness import Ordinary
from uks import UKS
from wire import Refused


class PullAbsence(PullCase):
    def proof(self, code=404, *, name=None, kind="pods", detail_code=404):
        raw = json.dumps(
            {
                "clusters": [{"cluster": {"server": "https://example.invalid:6443"}}],
                "users": [{"user": {}}],
            }
        ).encode()
        path = self.store.root / "fake.json"
        path.write_bytes(raw)
        path.chmod(0o600)
        self.worker.p.update(
            kubeconfig=str(path), sha256=hashlib.sha256(raw).hexdigest()
        )
        self.worker.confirm_absent = UKS.confirm_absent.__get__(self.worker)

        def exchange(_conn, request, **opts):
            job = self.remote.assignment
            self.assertEqual(request.path, f"/api/v1/namespaces/{NS}/pods/{job}")
            self.assertEqual(request.method, "GET")
            target = name or job
            return code, {
                "kind": "Status",
                "apiVersion": "v1",
                "metadata": {},
                "status": "Failure",
                "message": f'{kind} "{target}" not found',
                "reason": "NotFound",
                "code": detail_code,
                "details": {"kind": kind, "name": target},
            }

        self.enterContext(patch("pod_receipt.client_context", return_value=(None, {})))
        self.enterContext(patch("pod_receipt.http.client.HTTPSConnection"))
        self.exchange = self.enterContext(
            patch("pod_receipt.exchange", side_effect=exchange)
        )

    def refused(self):
        self.blocked()
        self.assert_submission_held()
        self.assertTrue(self.worker.observed.conflict)
        with self.assertRaises(Refused):
            self.worker.remove(self.worker.uid)
        self.exchange.assert_called_once()

    def test_confirmed(self):
        self.proof()
        self.assertEqual(self.exercise()["decisions"], ["CLOSED", "RELEASE"])
        self.exchange.assert_called_once()
        self.assertIsNone(self.owner.uid())

    def test_empty_but_present(self):
        self.proof(200)
        delete = self.pods.delete
        read = self.pods.read

        def keep(uid):
            current = self.pods.current()
            receipt = delete(uid)
            self.pods.obj = current
            self.pods.read = lambda: b""
            return receipt

        with patch.object(self.pods, "delete", side_effect=keep):
            self.refused()
        self.assertTrue(read())

    def test_wrong_name(self):
        self.proof(name="foreign")
        self.refused()

    def test_wrong_kind(self):
        self.proof(kind="secrets")
        self.refused()

    def test_wrong_code_type(self):
        self.proof(detail_code=404.0)
        self.refused()

    def test_interrupted(self):
        self.proof()
        self.exchange.side_effect = OSError()
        self.refused()


class OrdinaryAbsence(Shutdown, PullAbsence):
    def setUp(self):
        super().setUp()
        self.remote.worker = self.worker = Ordinary(self.pods)


if __name__ == "__main__":
    unittest.main()
