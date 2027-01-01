"""Admission and teardown must be observable even on partial failure."""

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from ledger import Ledger
from observations import Observations
from qualify import Approval, fixture, qualify
from responder import verify_version
from test_uks_profile import IMAGE, UID, pod
from test_worker import wrap_worker
from uks import UKS
from wire import Refused
from worker import exact_snapshot


class Shutdown(unittest.TestCase):
    def test_app_version(self):
        with (
            patch("responder.sp.check_output", return_value=b"codex-cli 0.177.2"),
            self.assertRaises(Refused),
        ):
            verify_version()

    def test_exact_permissions(self):
        with tempfile.TemporaryDirectory() as root:
            page = Path(root) / "index.html"
            page.write_bytes(b"test")
            for mode in (0o600, 0o664, 0o744):
                page.chmod(mode)
                with self.assertRaises(Refused):
                    exact_snapshot(Path(root))
            page.chmod(0o644)
            self.assertTrue(exact_snapshot(Path(root)))

    def test_admission_uid_survives_rejection(self):
        with tempfile.TemporaryDirectory() as root:
            repo = Path(root) / "repo"
            base = fixture(repo)
            store = Ledger(Path(root), "qualification", repo)
            self.addCleanup(store.db.close)
            k = UKS.__new__(UKS)
            k.observed = Observations()
            k.p = {"image": IMAGE}
            k.uid = k.job = None
            k.guard = Mock()

            def reply(*args, body=None):
                actual = pod()
                actual["metadata"].update(k.expected["metadata"])
                del actual["spec"]["nodeName"]
                actual["spec"]["hostNetwork"] = True
                return json.dumps(actual).encode()

            k.api = Mock(side_effect=reply)
            with self.assertRaises(Refused):
                qualify(
                    store,
                    base,
                    wrap_worker(k),
                    None,
                    Approval(confirm=Mock(), consent=True),
                )
            row = store.db.execute("SELECT * FROM sessions").fetchone()
            self.assertEqual(row["uid"], UID)
            self.assertEqual(row["state"], "cleanup-required")
            self.assertTrue(row["reserved"])
            self.assertIsNone(row["result"])

    def test_timeout_reaps_detached_process(self):
        with tempfile.TemporaryDirectory() as root:
            child = Path(root) / "pid"
            launcher = """import subprocess,sys,time
p=subprocess.Popen([sys.executable,"-c","import time; time.sleep(15)"],start_new_session=True)
with open(sys.argv[1],"w") as f: f.write(str(p.pid))
time.sleep(12)
"""
            script = """import sys
sys.path.insert(0,sys.argv[1])
from observer import supervise
sys.exit(supervise([sys.executable,"-IB","-c",sys.argv[2],sys.argv[3]],1))
"""
            result = subprocess.run(
                [sys.executable, "-IB", "-c", script, str(HERE), launcher, str(child)],
                check=False,
                timeout=8,
            )
            self.assertEqual(result.returncode, 20)
            with self.assertRaises(ProcessLookupError):
                os.kill(int(child.read_text()), 0)


if __name__ == "__main__":
    unittest.main()
