"""Fail closed on corrupt worker records and incomplete observer cleanup."""

import io
import socket
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from browser import browse
from exercise import AFTER, BEFORE
from ledger import Ledger
from page import ACK, PAGE, fetch, packet, receive
from qualify import fixture, qualify
from test_delivery import run
from test_qualification import UID, reply
from transport import forward
from wire import Refused

from workspace import Workspace


class PageTransport(unittest.TestCase):
    def test_http_fixture(self):
        with tempfile.TemporaryDirectory() as tmp, patch("page.ROOT", Path(tmp)):
            path = Path(tmp) / "index.html"
            for body in (BEFORE, AFTER + b"!", b""):
                path.write_bytes(body)
                with self.assertRaises(Refused):
                    fetch()
            path.write_bytes(AFTER)
            self.assertEqual(fetch(), AFTER)

    def test_corrupt_records(self):
        for raw in (b"P", b"P\0\0\0\0", b"A\0\1\0\1", b"X\0\0\0\1a", b"P\0\0\0\2a"):
            left, right = socket.socketpair()
            with left, right, self.assertRaises(Refused):
                left.sendall(raw)
                left.shutdown(socket.SHUT_WR)
                receive(right.fileno())

    def test_tunnel_requires_one_matching_page(self):
        good = packet(PAGE, UID.encode() + b"\n" + AFTER)
        for raw, calls, passed in (
            (good, 1, True),
            (good + good, 1, False),
            (packet(PAGE, b"stale\n" + AFTER), 0, False),
            (packet(PAGE, UID.encode() + b"\n" + BEFORE), 0, False),
            (packet(ACK, UID.encode()), 0, False),
            (good[:-1], 0, False),
        ):
            client, app = socket.socketpair()
            worker, pipe = socket.socketpair()
            with client, app, worker, pipe, pipe.makefile("rb", buffering=0) as out:
                worker.sendall(raw)
                worker.shutdown(socket.SHUT_WR)
                listener = Mock()
                listener.accept.return_value = client, None
                process = Mock(stdout=out, stdin=io.BytesIO())
                observer = Mock()
                observed = threading.Event()
                forward(listener, process, threading.Event(), observer, UID, observed)
                self.assertEqual(observed.is_set(), passed)
                self.assertEqual(observer.call_count, calls)

    def test_invalid_input_never_launches(self):
        with patch("browser.run") as launch, self.assertRaises(Refused):
            browse(Path(sys.executable), BEFORE, threading.Event())
        launch.assert_not_called()

    def test_failed_observer_cannot_publish(self):
        for code, pending in ((20, False), (2, True)):
            with tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                repo = root / "fixture"
                base = fixture(repo)
                store = Ledger(root, "qualification", repo)
                self.addCleanup(store.db.close)
                target = Mock(browser=Path(sys.executable))
                target.create.return_value = target.identity.return_value = UID
                target.command.return_value = reply(AFTER)
                target.remove.return_value = True
                with (
                    patch("qualify.run_turn", side_effect=run),
                    patch(
                        "browser.run",
                        return_value=Mock(returncode=code, stdout=b"PASS\n"),
                    ),
                    self.assertRaises(Refused),
                ):
                    qualify(store, base, target, None, Mock())
                row = store.db.execute("SELECT * FROM sessions").fetchone()
                target.remove.assert_called_once_with(UID)
                self.assertTrue(row["reserved"])
                self.assertEqual(
                    row["state"], "cleanup-required" if pending else "account-check"
                )
                self.assertFalse(row["result"])
                self.assertFalse(
                    Workspace(row).git("for-each-ref", "refs/heads/warren/")
                )


if __name__ == "__main__":
    unittest.main()
