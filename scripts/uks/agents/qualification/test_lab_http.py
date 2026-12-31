"""Prove that a single ambiguous Pod absence cannot advance recovery."""

import json
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent), str(HERE / "offline")]
from http_fixture import CHUNKED, chunk, fixed, length, replies
from lab_pods import Absent
from lab_requests import request
from ledger import Ledger
from owner_fixture import FixtureOwner
from pull_admission import DRIVER, Admission
from pull_recovery import Cleanup, Journal
from restricted import IMAGE
from slot_setup import reserve
from test_uks_profile import JOB
from wire import Refused

ABSENCE = json.dumps(
    {
        "kind": "Status",
        "apiVersion": "v1",
        "metadata": {},
        "status": "Failure",
        "reason": "NotFound",
        "details": {"kind": "pods", "name": JOB},
        "message": f'pods "{JOB}" not found',
        "code": 404,
    }
).encode()
ENCODED = chunk(ABSENCE[:13]) + chunk(ABSENCE[13:]) + chunk(b"")


class LabHttp(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        policy = Admission(JOB, IMAGE)
        self.peer = FixtureOwner()
        db = Ledger(root, "qualification", root)
        try:
            reserve(db, JOB)
            journal = Journal(db, policy)
            journal.begin()
            self.uid = self.peer.create(policy)
            journal.move("staging", "ready", secret=self.uid)
        finally:
            db.db.close()
        self.db = Ledger(root, "qualification", root)
        self.addCleanup(self.db.db.close)
        self.journal = Journal(self.db, policy)
        self.recovery = Cleanup(self.journal, self.peer, Absent(JOB))

    def test_complete_replies(self):
        with replies((CHUNKED, ENCODED), fixed(ABSENCE)) as frames:
            self.recovery.remove(JOB, None)
            self.assertTrue(all(frame.closed for frame in frames))
        self.assertEqual(self.journal.read()["phase"], "closed")
        self.assertIsNone(self.peer.uid())

    def test_exact_limit(self):
        raw = ABSENCE.ljust(65536)
        with replies(fixed(raw), (CHUNKED, chunk(raw) + chunk(b""))):
            self.recovery.remove(JOB, None)
        self.assertEqual(self.journal.read()["phase"], "closed")
        self.assertIsNone(self.peer.uid())

    def test_conflicting_lengths(self):
        n = len(ABSENCE)
        self.refuse_first(length(n) + length(n + 1), ABSENCE)

    def test_incomplete_terminator(self):
        self.refuse_first(CHUNKED, ENCODED[:-2])

    def refuse_first(self, headers, body):
        with replies((headers, body), fixed(ABSENCE)), self.assertRaises(Refused):
            self.recovery.remove(JOB, None)
        self.assertEqual(self.journal.read()["phase"], "ready")
        self.assertEqual(self.peer.uid(), self.uid)
        self.assertTrue(self.db.get(JOB)["reserved"])

    def test_final_get_cannot_prove_recovery_on_truncation(self):
        with (
            replies(fixed(ABSENCE), (CHUNKED, ENCODED[:-1])),
            self.assertRaises(Refused),
        ):
            self.recovery.remove(JOB, None)
        self.assertIsNone(self.peer.uid())
        self.assertTrue(self.db.get(JOB)["reserved"])
        self.assertIsNone(self.db.get(JOB)["result"])

    def test_invalid_frames(self):
        n = len(ABSENCE)
        header = length(n)
        for headers, body in [
            (b"", ABSENCE),
            (header + header, ABSENCE),
            (length(n + 1), ABSENCE),
            (header, ABSENCE + b"!"),
            (header + CHUNKED, ENCODED),
            (CHUNKED + CHUNKED, ENCODED),
            (b"Transfer-Encoding: gzip\r\n", ABSENCE),
            (CHUNKED, ENCODED + b"!"),
            (CHUNKED, ENCODED[:-5]),
            (CHUNKED, ENCODED[:-5] + b"0\r\nContent-Length: 1\r\n\r\n"),
            (CHUNKED, ENCODED.replace(b"\r\n", b"\n", 1)),
            (CHUNKED, chunk(ABSENCE)[:-2] + b"xx0\r\n\r\n"),
            (CHUNKED, b"10001\r\n"),
            (CHUNKED, chunk(ABSENCE.ljust(65536)) + chunk(b" ") + chunk(b"")),
            fixed(ABSENCE.ljust(65537)),
        ]:
            with (
                self.subTest(headers=headers, size=len(body)),
                replies((headers, body)) as frames,
            ):
                with self.assertRaises(Refused):
                    request("GET", "pods/" + JOB, DRIVER)
                self.assertTrue(frames[0].closed)


if __name__ == "__main__":
    unittest.main()
