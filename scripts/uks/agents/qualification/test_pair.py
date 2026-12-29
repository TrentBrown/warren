"""A verified browser is required for UKS. Never run the probe on the controller."""

import io
import os
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
import browser_worker
from exercise import AFTER, BEFORE
from remote_browser import Pair
from test_uks_profile import JOB, UID
from uks import UKS
from wire import Refused
from worker import executor

OTHER = UID[:-1] + "2"


def wrap_worker(state, worker):
    profile = {"context": "test", "sha256": "pin", "verified": {}}
    profiles = [dict(profile, image="a@a"), dict(profile, image="b@b")]
    with patch("uks.profile", side_effect=profiles), patch.object(UKS, "guard"):
        pair = Pair(None, None, state)
    pair.worker = worker

    def companion(job, *, before_send):
        before_send()
        pair.browser.job = job
        pair.browser.uid = OTHER
        return OTHER

    pair.browser.create = Mock(side_effect=companion)
    pair.browser.identity = Mock(return_value=OTHER)
    pair.browser.remove = Mock(return_value=True)
    return pair


class BrowserPod(unittest.TestCase):
    def pair(self, **changes):
        image = {
            "image": "w@worker",
            "context": "test",
            "sha256": "config",
            "verified": {},
        }
        browser = dict(image, image="b@browser")
        browser.update(changes)
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        with (
            patch("uks.profile", side_effect=[image, browser]),
            patch.object(UKS, "guard"),
        ):
            pair = Pair(None, None, Path(tmp.name))
        pair.worker.job = JOB
        pair.worker.uid = UID
        pair.worker.identity = Mock(return_value=UID)
        pair.worker.remove = Mock(return_value=True)
        pair.browser.identity = Mock(return_value=OTHER)
        pair.browser.remove = Mock(return_value=True)
        return pair

    def test_profiles(self):
        for delta in (
            {"image": "other@worker"},
            {"sha256": "other"},
            {"context": "other"},
        ):
            with self.assertRaises(Refused):
                self.pair(**delta)

    def test_uncertain_creation_retains_intent(self):
        pair = self.pair()
        pair.browser.guard = Mock()
        pair.bind(JOB, lambda: True)
        pair.submitted = True
        pair.browser.api = Mock(side_effect=TimeoutError)
        with self.assertRaises(TimeoutError):
            pair.identity()
        self.assertTrue((pair.state / f"{JOB}.browser-intent.json").is_file())
        with self.assertRaises(Refused):
            pair.remove(UID)
        pair.worker.remove.assert_called_once_with(UID)
        pair.browser.remove.assert_not_called()

    def test_teardown_requires_both(self):
        pair = self.pair()
        pair.attempted = True
        pair.browser.uid = OTHER
        pair.worker.remove.side_effect = TimeoutError
        with self.assertRaises(TimeoutError):
            pair.remove(UID)
        pair.browser.remove.assert_called_once_with(OTHER)
        pair.worker.remove.side_effect = None
        pair.browser.remove.return_value = False
        self.assertFalse(pair.remove(UID))

    def test_cancel_during_policy_check(self):
        for role in ("worker", "browser"):
            with self.subTest(role=role):
                pair = self.pair()
                pod = getattr(pair, role)
                pod.uid = pod.job = None
                pod.api = Mock()
                stop = threading.Event()
                pod.guard = stop.set

                def active(stop=stop):
                    return not stop.is_set()

                pair.bind(JOB, active)
                pair.submitted = role == "browser"
                with self.assertRaises(Refused):
                    if role == "worker":
                        pair.create(JOB)
                    else:
                        pair.identity()
                pod.api.assert_not_called()
                self.assertFalse(pair.attempted)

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

    def test_replies(self):
        pod = self.pair().browser
        pod.uid, pod.job = OTHER, JOB
        pod.args = Mock(return_value=["fake"])
        for fault in ("stale", "wrong-uid", "extra", "failed", "ok"):
            pending = threading.Event()

            def invoke(cmd, fault=fault, **kwargs):
                data = kwargs["input"]
                self.assertEqual(data[32:], AFTER)
                challenge = bytes(32) if fault == "stale" else data[:32]
                uid = UID if fault == "wrong-uid" else OTHER
                extra = b"extra" if fault == "extra" else b""
                if fault == "failed":
                    raise TimeoutError
                return Mock(stdout=challenge + uid.encode() + b"\nPASS\n" + extra)

            with patch("remote_browser.sp.run", side_effect=invoke):
                if fault == "ok":
                    pod.probe(AFTER, pending)
                else:
                    with self.assertRaises((Refused, TimeoutError)):
                        pod.probe(AFTER, pending)
            self.assertEqual(pending.is_set(), fault != "ok")
            self.assertEqual(pod.args.call_args.args[-2:], ("observe", OTHER))

    def test_worker_input(self):
        for body in (BEFORE, AFTER + b"!", AFTER):
            data = bytes(32) + body
            out = io.BytesIO()
            with (
                patch.object(sys, "argv", ["worker", "observe", OTHER]),
                patch.dict(os.environ, POD_UID=OTHER, CHROME_BIN="/opt/chromium"),
                patch("browser_worker.signal.alarm"),
                patch("browser_worker.Path.exists", return_value=False),
                patch("browser_worker.browse") as probe,
                patch("sys.stdin", Mock(buffer=io.BytesIO(data))),
                patch("sys.stdout", Mock(buffer=out)),
            ):
                if body == AFTER:
                    browser_worker.main()
                    probe.assert_called_once()
                    self.assertEqual(
                        out.getvalue(), bytes(32) + OTHER.encode() + b"\nPASS\n"
                    )
                else:
                    with self.assertRaises(Refused):
                        browser_worker.main()
                    probe.assert_not_called()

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
