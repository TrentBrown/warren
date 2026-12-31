"""No cluster, installed services or runtime admission pins are needed."""

import hashlib
import sys
import unittest
from pathlib import Path
from subprocess import CompletedProcess

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE / "offline")]
from closeout import (
    PROGRESS,
    RESTORED,
    canonical,
    verify_closed,
    verify_completion,
    verify_delivery,
)
from wire import Refused


class Reporting(unittest.TestCase):
    def setUp(self):
        self.receipt = dict(job="j", pod="p", secret="s", nonce="n", image="i")
        self.trace = dict(
            self.receipt,
            node="two",
            lifecycle=["created", "ready", "completed", "absent"],
            exit=0,
            secretAbsent=True,
            gaps=[],
            pull="Pulled",
        )
        self.closed = dict(
            job="j",
            node="two",
            nonce="n",
            trace=hashlib.sha256(canonical(self.trace)).hexdigest(),
        )
        self.delivery = dict(
            job="j",
            check_exit=0,
            browser_checks=["turn", "independent"],
            base="b",
            tree="t",
            commit="c",
        )
        self.report = dict(
            self.delivery,
            consent=True,
            transport_closed=True,
            proof=dict(uid="p", calls=[f"call_{i:024x}" for i in range(4)]),
            decisions=["CLOSED", "RELEASE"],
            image="i",
            branch="refs/heads/warren/j",
            events=(
                "requested reserved ready attached opening opened sending started completed "
                "detached checking checked removing removed delivered"
            ).split(),
        )
        self.log = {
            "withdrawn": True,
            "restored": True,
            "local-complete": True,
            "attempt-2": {"probe": False},
            "attempt-2-closed": self.closed,
            "attempt-2-sealed": self.trace,
            "removed-j": self.receipt,
            "delivery": self.delivery,
        }

    def check(self, *lines, code=0):
        outcome = CompletedProcess([], code, b"\n".join(lines) + b"\n")
        verify_completion(outcome, self.log.get)
        self.assertEqual(verify_closed(self.log.get, 2, self.receipt), "two")
        verify_delivery(self.log.get, self.receipt, self.report)

    def test_progress_and_retired_admission(self):
        self.check(*PROGRESS, RESTORED)
        self.check(RESTORED)

    def test_incomplete_or_misleading_output(self):
        for lines in [
            (),
            PROGRESS,
            (RESTORED, RESTORED),
            (*PROGRESS, RESTORED, b"Held"),
            (b"unknown", RESTORED),
            (*reversed(PROGRESS), RESTORED),
        ]:
            with self.assertRaises(Refused):
                self.check(*lines)
        with self.assertRaises(Refused):
            self.check(*PROGRESS, RESTORED, code=3)

    def test_contradictory_records(self):
        for target, field, bad in [
            (self.log, "withdrawn", 1),
            (self.log, "restored", False),
            (self.log, "reservation-held", "j"),
            (self.log, "local-complete", None),
            (self.closed, "job", "other"),
            (self.closed, "trace", "stale"),
            (self.trace, "node", "other"),
            (self.delivery, "check_exit", False),
            (self.delivery, "tree", "other"),
            (self.report, "transport_closed", False),
            (self.report["proof"], "uid", "other"),
            (self.report, "image", "other"),
            (self.report, "branch", "refs/heads/warren/another"),
            (self.report, "events", ["delivered"]),
            (
                self.report,
                "events",
                [
                    "interrupted" if e == "completed" else e
                    for e in self.report["events"]
                ],
            ),
            (self.report, "decisions", ["CLOSED"]),
        ]:
            with self.subTest(field=field):
                previous = target.get(field)
                target[field] = bad
                with self.assertRaises(Refused):
                    self.check(*PROGRESS, RESTORED)
                target[field] = previous
                self.check(RESTORED)


if __name__ == "__main__":
    unittest.main()
