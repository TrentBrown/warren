"""Require an orderly end to the actual byte stream before verification."""

import socket
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from qualify import socket_directory
from test_qualification import JOB, UID, local_target
from transport import Driver
from wire import Refused

SERVE = """
import sys
print('READY %s', flush=True)
sys.stdin.buffer.read(32)
print('TUNNEL', flush=True)
assert sys.stdin.buffer.read()==b'hello'
sys.exit(%d)
"""


class Closure(unittest.TestCase):
    def exercise(self, code):
        target = local_target()
        target.command.return_value = [sys.executable, "-IB", "-c", SERVE % (UID, code)]
        driver = Driver(Mock(), target)
        driver.job = JOB
        driver.uid = UID
        driver.payload = b""
        with socket_directory() as tmp:
            link = Path(tmp)

            def connect():
                with (
                    driver.tunnel(link, "fixture"),
                    socket.socket(socket.AF_UNIX) as sock,
                ):
                    sock.connect(str(link / "worker"))
                    sock.sendall(b"hello")

            if code:
                with self.assertRaises(Refused):
                    connect()
            else:
                connect()
            self.assertFalse(driver.forwarding.is_set())
            self.assertEqual(driver.closed, code == 0)
            # Even a clean shutdown can't substitute for a completed, detached turn.
            with self.assertRaises(Refused):
                driver.check(JOB, UID)
            target.command.assert_called_once_with("serve")

    def test_unsuccessful_exit(self):
        self.exercise(1)

    def test_successful_exit(self):
        self.exercise(0)


if __name__ == "__main__":
    unittest.main()
