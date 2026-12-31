"""No cluster, installed services or runtime admission pins are needed."""

import hashlib
import json
import sys
import unittest
from pathlib import Path
from subprocess import CompletedProcess

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE), str(HERE / "offline")]
from closeout import (
    PROGRESS,
    RESTORED,
    canonical,
    verify_closed,
    verify_completion,
    verify_delivery,
)
from qualification_profile import GUARDS
from wire import Refused


class Reporting(unittest.TestCase):
    def setUp(self):
        self.receipt = dict(job="j", pod="p", secret="s", nonce="n", image="i")
        self.saved = json.loads(
            (HERE.parents[3] / "docs/uks-codex-qualification-result.json").read_bytes()
        )
        self.trace = dict(
            job="j",
            pod="p",
            secret="s",
            image="i",
            container="containerd://" + "a" * 64,
            namespace="warren-qualification",
            initialVersion="1",
            finalVersion="2",
            observed=["created", "absent"],
            exceptions=["local-host"],
            **{
                k: self.saved[k]
                for k in "scope ingress egress execRecording mutation samples".split()
            },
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
        self.delivery = {"job": "j"} | {
            k: self.saved[k]
            for k in "check_exit browser_checks base tree commit".split()
        }
        self.report = dict(
            self.delivery,
            operator_checks=self.saved["operator_checks"].copy(),
            untrusted_report="",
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

    def test_profile(self):
        expected = self.saved["operator_checks"]
        for key in expected:
            for bad in (False, 1, None, "true", "missing"):
                with self.subTest(key=key, bad=bad):
                    checks = expected.copy()
                    if bad == "missing":
                        del checks[key]
                    else:
                        checks[key] = bad
                    self.report["operator_checks"] = checks
                    with self.assertRaises(Refused):
                        self.check(RESTORED)
        self.report["operator_checks"] = expected
        self.check(RESTORED)

    def test_sealed_policy(self):
        for key, bad in [
            ("mutation", True),
            ("ingress", "unknown"),
            ("samples", 1),
            ("egress", "allow"),
            ("scope", "other"),
            ("finalVersion", "1"),
            ("observed", ["created"]),
            ("exceptions", ["unknown"]),
        ]:
            with self.subTest(field=key):
                previous = self.trace[key]
                self.trace[key] = bad
                self.closed["trace"] = hashlib.sha256(canonical(self.trace)).hexdigest()
                with self.assertRaises(Refused):
                    self.check(RESTORED)
                self.trace[key] = previous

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
            (self.report, "untrusted_report", "unexpected"),
            (
                self.report,
                "operator_checks",
                dict.fromkeys(GUARDS, True),
            ),
            (
                self.report,
                "operator_checks",
                self.saved["operator_checks"] | {"extra": True},
            ),
            (self.report, "proof", self.report["proof"] | {"extra": True}),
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
