"""Network-free regression tests. Live exercise is explicitly operator-run."""

import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path[:0] = [
    str(Path(__file__).resolve().parent),
    str(Path(__file__).resolve().parents[1]),
]
from codex_controller import request
from exercise import AFTER, BEFORE, files, verify
from host import Client
from isolation import Local
from ledger import Ledger
from qualify import fixture, qualify, socket_directory
from responder import Script
from transport import Driver
from wire import Refused, encode

JOB = "agent-" + "a" * 32
UID = "00000000-0000-0000-0000-000000000001"


def reply(content, code=0, uid=UID, stale=False, *, corrupt_page=False):
    suffix = uid.encode() + b"\n" + encode(files(content))
    source = f"""import hashlib,sys
challenge=sys.stdin.buffer.read(32)
prefix=(bytes(32) if {stale} else challenge)
page=challenge+{UID.encode()!r}+bytes([10])+{AFTER!r}
if {corrupt_page!r}:
    page=prefix+{uid.encode()!r}+bytes([10])+{content!r}
sys.stdout.buffer.write(b'P'+len(page).to_bytes(4,'big')+page)
sys.stdout.buffer.flush()
assert sys.stdin.buffer.read(37)==b'A'+(32).to_bytes(4,'big')+challenge
data=prefix+{suffix!r}
sys.stdout.buffer.write(hashlib.sha256(data).digest()+data)
sys.exit({code})"""
    return [sys.executable, "-IB", "-c", source]


class Evidence(unittest.TestCase):
    def test_script_requires_correlated_output(self):
        script = Script(UID)
        first = script.response({"tools": [{"name": "exec_command"}]})
        self.assertEqual(first["name"], "exec_command")
        result = {
            "type": "function_call_output",
            "output": f"exited with code 0\nproof:{UID}:original",
        }
        with self.assertRaises(Refused):
            script.response({"input": [dict(result, call_id="old")]})
        patch_call = script.response(
            {
                "input": [dict(result, call_id=first["call_id"])],
                "tools": [{"name": "apply_patch"}],
            }
        )
        self.assertEqual(patch_call["name"], "apply_patch")
        self.assertNotEqual(patch_call["call_id"], first["call_id"])

    def test_wrong_marker(self):
        for result in [
            "exited with code 0\nproof:other:browser",
            f"proof:{UID}:browser",
            f"exited with code 1\nproof:{UID}:tested",
            f"exited with code 0\nproof:{UID}:tested",
        ]:
            with self.assertRaises(Refused):
                verify(3, result, UID)

    def test_no_local_retry(self):
        broken = threading.Event()
        broken.set()
        proc = Mock()
        conn = Mock()
        conn.owner.store.get.return_value = {"stop": False}
        client = Client(proc, conn, broken)
        with self.assertRaises(Refused):
            client.send({"id": 4})
        with self.assertRaises(Refused):
            client.read()
        proc.stdin.write.assert_not_called()

    def test_server_request_rejected(self):
        conn = Mock()
        conn.owner.store.get.return_value = {"stop": False}
        client = Client(Mock(), conn, threading.Event())
        client.buffer = b'{"id":1,"method":"exec"}\n'
        with self.assertRaises(Refused):
            client.read()


def local_target(browser=None):
    target = Local(None, None, browser)
    target.create = Mock(return_value=UID)
    target.identity = Mock(return_value=UID)
    target.command = Mock()
    target.remove = Mock(return_value=True)
    return target


class Host(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.repo = self.root / "repo"
        self.base = fixture(self.repo)
        self.store = Ledger(self.root, "qualification", self.repo)
        self.addCleanup(self.store.db.close)
        self.target = local_target()

    def test_check_exact(self):
        driver = Driver(self.store, self.target)
        driver.observed.set()
        driver.observe = Mock()
        job = request(self.store, "check", self.base)
        driver.provision(job, encode(files(BEFORE)))
        for content, code, uid, stale in (
            (AFTER, 1, UID, False),
            (BEFORE, 0, UID, False),
            (AFTER, 0, "another", False),
            (AFTER, 0, UID, True),
            (AFTER, 0, UID, False),
        ):
            if content != AFTER or uid != UID or stale:
                self.target.command.return_value = reply(
                    content, code, uid, stale, corrupt_page=True
                )
                with self.assertRaises(Refused):
                    driver.check(job, UID)
            self.target.command.return_value = reply(content, code, uid, stale)
            if content != AFTER or code or uid != UID or stale:
                with self.assertRaises(Refused):
                    driver.check(job, UID)
            else:
                proof = driver.check(job, UID)
                self.assertEqual(proof.snapshot, encode(files(AFTER)))
                self.assertEqual(proof.check_exit, 0)
        self.assertEqual(driver.observe.call_count, 5)
        driver.observe.assert_called_with(AFTER)

    def test_cancel_during_turn(self):
        def cancel(owner, *_):
            self.store.cancel(owner.job)
            raise Refused()

        with patch("qualify.run_turn", side_effect=cancel), self.assertRaises(Refused):
            qualify(self.store, self.base, self.target, Path("unused"), Mock())
        row = self.store.db.execute("SELECT * FROM sessions").fetchone()
        self.assertEqual(row["state"], "cancelled")
        self.assertFalse(row["reserved"])
        self.target.remove.assert_called_once_with(UID)
        self.assertIsNone(row["result"])

    def test_lost_ack_holds_slot(self):
        self.target.remove.side_effect = TimeoutError()
        with (
            patch("qualify.run_turn", side_effect=EOFError()),
            self.assertRaises(TimeoutError),
        ):
            qualify(self.store, self.base, self.target, Path("unused"), Mock())
        row = self.store.db.execute("SELECT * FROM sessions").fetchone()
        self.assertEqual(row["state"], "cleanup-required")
        self.assertTrue(row["reserved"])
        self.assertIsNone(row["result"])
        self.target.remove.assert_called_once_with(UID)

    def test_local_transport_failure_releases_slot(self):
        with (
            patch("tempfile.tempdir", str(self.root / ("x" * 120))),
            socket_directory() as tmp,
        ):
            self.assertLess(len(tmp + "/worker"), 108)
            target = Local(Path(tmp), None, None)
            with (
                patch("isolation.Local.command", side_effect=OSError()),
                self.assertRaises(OSError),
            ):
                qualify(self.store, self.base, target, None, Mock())
            self.assertIsNone(target.uid)
            row = self.store.db.execute("SELECT * FROM sessions").fetchone()
            self.assertFalse(row["reserved"])
            self.assertEqual(row["state"], "failed")

    def test_wrong_initial_tree(self):
        with self.assertRaises(Refused):
            Driver(self.store, self.target).provision(JOB, encode(files(AFTER)))
        self.target.create.assert_not_called()


if __name__ == "__main__":
    unittest.main()
