"""Offline cancellation, stream, private terminal and malformed reply tests."""

import os
import pty
import select
import socket
import subprocess as sp
import sys
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import Mock, patch

A = Path(__file__).resolve().parent
sys.path[:0] = [str(A / "qualification"), str(A)]
from supervised.frames import Frames
from supervised.terminal import Terminal
from test_qualification import JOB, UID, local_target
from test_transport import SERVE
from transport import Driver
from wire import Refused


class Setup(unittest.TestCase):
    def worker(self, script):
        target = local_target()
        target.command.return_value = [sys.executable, "-IBu", "-c", script]
        driver = Driver(Mock(), target)
        driver.job, driver.uid, driver.payload = JOB, UID, b""
        return driver

    def test_loopback(self):
        for code in (0, 1):
            driver = self.worker(SERVE % (UID, code))

            def send():
                with driver.loopback("fixture", lambda: False) as (port, _):
                    with socket.create_connection(
                        ("127.0.0.1", port), timeout=2
                    ) as sock:
                        sock.sendall(b"hello")

            if code:
                with self.assertRaises(Refused):
                    send()
            else:
                send()
            self.assertEqual(driver.closed, code == 0)
            self.assertFalse(driver.forwarding.is_set())

    def test_cancel_partial_handshake(self):
        for line in ("REA", f"READY {UID}\nTUN"):
            driver = self.worker(
                f"import time,sys;sys.stdout.write({line!r});sys.stdout.flush();time.sleep(5)"
            )
            stop = threading.Event()
            threading.Timer(0.2, stop.set).start()
            with self.assertRaises(Refused), driver.loopback("fixture", stop.is_set):
                self.fail()
            self.assertTrue(stop.is_set())
            self.assertFalse(driver.forwarding.is_set() or driver.closed)

    def test_nonfinite(self):
        for bad in (b"NaN", b"Infinity", b"-Infinity", b"1e9999"):
            with sp.Popen(["cat"], stdin=sp.PIPE, stdout=sp.PIPE, bufsize=0) as process:
                frames = Frames(process, lambda: False, 3)
                process.stdin.write(
                    b'{"method":"turn/completed","params":{"turn":{"items":['
                    + bad
                    + b"]}}}\n"
                )
                with self.assertRaises(ValueError):
                    frames.read()


class PrivateTTY(unittest.TestCase):
    def test_decisions(self):
        master, slave = pty.openpty()
        self.addCleanup(os.close, master)
        self.addCleanup(os.close, slave)
        native_open = open

        def tty(path, mode):
            self.assertEqual(path, "/dev/tty")
            return native_open(
                os.ttyname(slave),
                mode,
                opener=lambda path, flags: os.open(path, flags | os.O_NOCTTY),
            )

        terminal = Terminal()
        proof = Mock(tree="fixture-tree")
        with patch("supervised.terminal.open", tty), ThreadPoolExecutor(1) as pool:
            terminal.device("https://auth.openai.com/device", "fixture-code")
            self.assertIn(b"fixture-code", os.read(master, 4096))
            for word in ("INCLUDED", "CLOSED", "RELEASE"):
                for accept in (False, True):
                    os.write(master, b"premature\n")
                    if word == "INCLUDED":
                        reply = pool.submit(
                            terminal.approve_subscription,
                            "fixture@example.invalid",
                            "pro",
                        )
                    else:
                        reply = pool.submit(terminal.confirm, word, JOB, proof)
                    buf = b""
                    try:
                        while b"press Return to confirm." not in buf:
                            self.assertTrue(select.select([master], [], [], 3)[0])
                            buf += os.read(master, 4096)
                        self.assertIn(b"Type " + word.encode() + b" and", buf)
                    finally:
                        os.write(
                            master, word.encode() + (b"" if accept else b" ") + b"\n"
                        )
                    self.assertIs(reply.result(3), accept)


if __name__ == "__main__":
    unittest.main()
