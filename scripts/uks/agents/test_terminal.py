"""Subprocess tests with private PTYs and no real kubeconfig or cluster access."""

import hashlib
import json
import os
import pty
import select
import signal
import subprocess as sp
import sys
import termios
import time
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from session_fixtures import CONFIG, SessionFixture
from test_cluster import FAKE


class Terminal(SessionFixture):
    def setUp(self):
        super().setUp()
        fake = self.root / "kubectl"
        fake.write_text("#!" + sys.executable + " -IB\n" + FAKE)
        fake.chmod(0o700)
        (self.root / "hold").touch()
        cfg = self.root / "offline"
        cfg.write_bytes(b"test")
        profile = self.root / "profile"
        profile.write_text(
            json.dumps(
                CONFIG
                | {"kubeconfig": str(cfg), "sha256": hashlib.sha256(cfg.read_bytes()).hexdigest()}
            )
        )
        self.request = self.job()
        self.args = [self.root, "first", self.repo, profile, self.request]
        self.master, self.slave = pty.openpty()
        self.addCleanup(os.close, self.slave)
        self.addCleanup(self.disconnect)
        self.original = termios.tcgetattr(self.slave)
        self.proc = self.launch("attach")
        self.expect(b"Type APPROVE:")
        os.write(self.master, b"APPROVE\n")
        self.expect(b"RAW SESSION")
        self.assertNotEqual(termios.tcgetattr(self.slave), self.original)

    def disconnect(self):
        if self.master is not None:
            os.close(self.master)
            self.master = None

    def launch(self, action):
        child = sp.Popen(
            [sys.executable, "-IB", HERE / "operator_session.py", action, *self.args],
            env={"PATH": str(self.root), "HOME": str(self.root)},
            stdin=self.slave,
            stdout=self.slave,
            stderr=self.slave,
        )
        self.addCleanup(child.wait, 5)
        self.addCleanup(child.kill)
        return child

    def expect(self, token):
        deadline = time.monotonic() + 6
        data = b""
        while token not in data:
            left = deadline - time.monotonic()
            self.assertTrue(
                left > 0 and select.select([self.master], [], [], left)[0], repr(data[-140:])
            )
            data += os.read(self.master, 4096)

    def test_contention_and_cancel(self):
        contender = self.launch("reconcile")
        self.assertNotEqual(contender.wait(4), 0)
        self.assertTrue((self.root / "pod").exists())
        self.store.cancel(self.request)
        self.expect(b"Type CLOSED:")
        self.assertEqual(termios.tcgetattr(self.slave), self.original)
        os.write(self.master, b"CLOSED\n")
        self.assertNotEqual(self.proc.wait(5), 0)
        status = self.store.status(self.request)
        self.assertFalse(status["account_pending"])
        self.assertEqual(status["state"], "cancelled")
        self.assertFalse((self.root / "pod").exists())

    def test_hangup(self):
        self.disconnect()
        self.proc.send_signal(signal.SIGHUP)
        self.assertNotEqual(self.proc.wait(6), 0)
        actions = (self.root / "calls").read_text().splitlines()
        self.assertEqual(actions[-3:], ["logout", "delete", "absent"])
        self.assertEqual(self.store.status(self.request)["state"], "failed")
        self.assertTrue(self.store.status(self.request)["account_pending"])


if __name__ == "__main__":
    unittest.main()
