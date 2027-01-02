"""Durations must fit the reported clocks, regardless of arrival order."""

import sys
import unittest
from pathlib import Path

A = Path(__file__).resolve().parent
sys.path[:0] = [str(A / "qualification"), str(A)]
import test_supervised_contract as contract
from supervised.thread_evidence import ThreadEvidence
from test_supervised_payload import COMMAND
from test_supervised_validation import SECOND, item_event, turn_events
from wire import Refused


def observe(evidence, event):
    evidence.notice(event["method"], event["params"])


class Durations(unittest.TestCase):
    def test_impossible_across_rpc_boundary(self):
        for early in (False, True):
            for target in ("turn", "envelope", "item"):
                events = turn_events(0, 1000)
                completion = events[2]["params"]
                completion["item"] = completion["item"].copy()
                record = {
                    "turn": events[-1]["params"]["turn"],
                    "envelope": completion,
                    "item": completion["item"],
                }[target]
                record["durationMs"] = 9000
                with (
                    self.subTest(early=early, target=target),
                    self.assertRaises(Refused),
                ):
                    contract.Contract.exercise(early=early, turn=events)

    def test_turn_precision_in_both_orders(self):
        for seconds, low, high in ((0, 0, 999), (1, 1, 1999), (3, 2001, 3999)):
            begin = {"startedAt": SECOND}
            for elapsed in (low, high, high + 1, max(0, low - 1)):
                end = {"completedAt": SECOND + seconds, "durationMs": elapsed}
                for first, last in ((begin, end), (end, begin)):
                    with self.subTest(first=first, last=last):
                        evidence = ThreadEvidence()
                        evidence.turn_time(first)
                        if low <= elapsed <= high:
                            evidence.turn_time(last)
                        else:
                            with self.assertRaises(Refused):
                                evidence.turn_time(last)

    def test_duration_must_cover_known_items(self):
        for early in (False, True):
            for duration in (None, 1000, 1999, 999, 0):
                events = turn_events(0, 1000)
                events[-1]["params"]["turn"]["durationMs"] = duration
                with self.subTest(early=early, duration=duration):
                    if duration in (999, 0):
                        with self.assertRaises(Refused):
                            contract.Contract.exercise(early=early, turn=events)
                    else:
                        contract.Contract.exercise(early=early, turn=events)

    def test_one_known_turn_bound(self):
        # Both item times are in the middle second. A duration covering
        # those items alone can still be too short to reach a known bound.
        for bound in ({"startedAt": SECOND}, {"completedAt": SECOND + 2}):
            for late in (True, False):
                evidence = ThreadEvidence()
                turn = bound | {"durationMs": 500}
                if not late:
                    evidence.turn_time(turn)
                item = {"id": "a", "type": "plan", "text": ""}
                with self.subTest(bound=bound, late=late), self.assertRaises(Refused):
                    observe(evidence, item_event(item, start=1200))
                    observe(evidence, item_event(item, end=1700))
                    if late:
                        evidence.turn_time(turn)

    def test_item_lifecycle_uses_millisecond_precision(self):
        for duration in (None, 99, 100, 101):
            events = turn_events(0, 1000)
            events[2]["params"]["durationMs"] = duration
            with self.subTest(duration=duration):
                if duration in (None, 100):
                    contract.Contract.exercise(turn=events)
                else:
                    with self.assertRaises(Refused):
                        contract.Contract.exercise(turn=events)

    def test_scripted_turn_with_partial_first_and_last_seconds(self):
        # Relative times observed with the pinned app-server and offline model.
        evidence = ThreadEvidence()
        item = {"id": "a", "type": "plan", "text": ""}
        observe(evidence, item_event(item, start=911))
        observe(evidence, item_event(item, end=2605))
        evidence.turn_time(
            {"startedAt": SECOND, "completedAt": SECOND + 2, "durationMs": 1715}
        )

    def test_command_execution_fits_its_own_item(self):
        for elapsed in (0, 40, 100, 101):
            evidence = ThreadEvidence()
            observe(evidence, item_event(COMMAND, start=50))
            event = item_event(COMMAND | {"durationMs": elapsed}, end=150)
            with self.subTest(elapsed=elapsed):
                if elapsed > 100:
                    with self.assertRaises(Refused):
                        observe(evidence, event)
                else:
                    observe(evidence, event)

    def test_parallel_tools_do_not_add_their_durations(self):
        evidence = ThreadEvidence()
        a, b = COMMAND, COMMAND | {"id": "second"}
        for event in (
            item_event(a, start=900),
            item_event(b, start=950),
            item_event(b | {"durationMs": 150}, end=1100),
            item_event(a | {"durationMs": 300}, end=1200),
        ):
            observe(evidence, event)
        evidence.turn_time(
            {"startedAt": SECOND, "completedAt": SECOND + 1, "durationMs": 300}
        )


if __name__ == "__main__":
    unittest.main()
