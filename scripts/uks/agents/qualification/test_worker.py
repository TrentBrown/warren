"""Single worker package and identity checks."""

import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from package_check import FILES, stage
from qualification_profile import GUARDS
from targets import Local, Remote
from targets import docker as inspect_docker
from test_qualification import IMAGE_ID, JOB
from wire import Refused
from worker import executor


def wrap_worker(worker):
    with patch("targets.UKS", return_value=worker):
        worker.p = {"image": "example", "verified": dict.fromkeys(GUARDS, True)}
        return Remote(None)


RUNNING = {
    "Status": "running",
    "Running": True,
    "OOMKilled": False,
    "ExitCode": 0,
    "Dead": False,
    "Paused": False,
    "Restarting": False,
    "Error": "",
}
EXITED = dict(RUNNING, Status="exited", Running=False)


class Worker(unittest.TestCase):
    def test_combined_build(self):
        with tempfile.TemporaryDirectory() as root:
            output = Path(root) / "context"
            stage(output)
            self.assertEqual({p.name for p in output.iterdir()}, {"Dockerfile", *FILES})
            for name in FILES:
                source = HERE.parent if name == "wire.py" else HERE
                self.assertEqual(
                    (output / name).read_bytes(), (source / name).read_bytes()
                )
            with self.assertRaises(FileExistsError):
                stage(output)

    def test_private_local_runtime(self):
        with self.assertRaises(Refused):
            Local("latest")
        local = Local(IMAGE_ID)
        local.bind(JOB, lambda: True)
        with patch("targets.docker", return_value="b" * 64) as docker:
            uid = local.create(JOB)
            flags = docker.call_args.args
            for flag in (
                "--pull=never",
                "--network=none",
                "--read-only",
                "--cap-drop=ALL",
                "--user=1000:1000",
                "--security-opt=no-new-privileges",
                "POD_UID=" + uid,
            ):
                self.assertIn(flag, flags)
            self.assertFalse(
                any(
                    f.startswith(("--mount", "--volume", "--privileged")) for f in flags
                )
            )
            record = {
                "State": RUNNING,
                "Config": {"Env": ["POD_UID=" + uid]},
                "Id": local.cid,
                "Image": IMAGE_ID,
                "Name": "/" + JOB,
                "RestartCount": 0,
            }
            docker.return_value = json.dumps([record])
            self.assertEqual(local.identity(), uid)
            for change in (
                {"RestartCount": 1},
                {"Id": "other"},
                {"Config": {"Env": []}},
                {"Image": "other"},
            ):
                docker.return_value = json.dumps([record | change])
                with self.assertRaises(Refused):
                    local.command("check")

    def remove_with(self, *, early=None, before=RUNNING, after=EXITED):
        local = Local(IMAGE_ID)
        local.bind(JOB, lambda: True)
        cid = "b" * 64
        with patch("targets.docker", return_value=cid) as docker:
            uid = local.create(JOB)

            def record(state):
                return json.dumps(
                    [
                        {
                            "State": state,
                            "Config": {"Env": ["POD_UID=" + uid]},
                            "Id": cid,
                            "Image": IMAGE_ID,
                            "Name": "/" + JOB,
                            "RestartCount": 0,
                        }
                    ]
                )

            if early:
                docker.return_value = record(early)
                with self.assertRaises(Refused):
                    local.identity()
            docker.side_effect = [record(before), "", "0", record(after), cid, ""]
            clean = local.remove(uid)
            docker.assert_any_call("rm", cid)
            self.assertIsNone(local.uid)
            return clean

    def test_absence_probe_preserves_nonempty_output(self):
        with patch("targets.sp.check_output") as output:
            for raw in (b"", b" ", b"\n", b"\f", b"container\n"):
                output.return_value = raw
                self.assertEqual(inspect_docker("ps", "-aq"), raw.decode())

    def test_bad_sample_survives_clean_teardown(self):
        self.assertTrue(self.remove_with())
        for fault in (
            {"OOMKilled": True},
            {"ExitCode": 1},
            {"ExitCode": False},
            {"Dead": True},
            {"Paused": True},
            {"Restarting": True},
            {"OOMKilled": None},
            {"Error": "failure"},
        ):
            with self.subTest(fault=fault):
                self.assertFalse(self.remove_with(early=RUNNING | fault))
                self.assertFalse(self.remove_with(before=RUNNING | fault))
                self.assertFalse(self.remove_with(after=EXITED | fault))

    def test_wrong_executor_version(self):
        with (
            patch("worker.shutil.which", return_value=__file__),
            patch("worker.hashlib.file_digest") as digest,
            patch("worker.sp.check_output", return_value=b"codex-exec-server 0.0.0"),
        ):
            digest.return_value.hexdigest.return_value = (
                "d4415cb2ac986feed65ce3eb7afdb17200b611e708f938f4911812212e466c9d"
            )
            with self.assertRaises(Refused):
                executor()

    def test_wrong_executor_is_never_launched(self):
        with (
            patch("worker.shutil.which", return_value=__file__),
            patch("worker.sp.check_output") as launch,
        ):
            with self.assertRaises(Refused):
                executor()
            launch.assert_not_called()


if __name__ == "__main__":
    unittest.main()
