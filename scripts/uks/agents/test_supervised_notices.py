"""Reject malformed evidence before the next send or any terminal credit."""

import json
import subprocess as sp
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

A = Path(__file__).resolve().parent
sys.path[:0] = [str(A / "qualification"), str(A)]
from supervised.account import signed_in_event
from supervised.frames import Frames
from supervised.payload import item_body
from supervised.thread_evidence import ThreadEvidence
from supervised.turn_record import turn_record
from test_supervised_order import after_prompt, notice
from test_supervised_payload import CHANGE, COMMAND, PATCH, begin
from wire import Refused


class Notices(unittest.TestCase):
    def test_before_send_and_during_turn(self):
        with sp.Popen(["cat"], stdin=sp.PIPE, stdout=sp.PIPE, bufsize=0) as proc:
            for name in (
                "",
                " ",
                "unknown",
                "account/updated\0",
                "account/rateLimits/updated ",
                "account/ratelimits/updated",
                "error",
                " thread/started",
                "turn/completed\n",
            ):
                for sending in (True, False):
                    frames = Frames(proc, lambda: False, 2)
                    frames.observe = signed_in_event
                    record = notice(name, rateLimits={"primary": {"usedPercent": 100}})
                    frames.buffer.extend(json.dumps(record).encode() + b"\n")
                    with patch("supervised.frames.os.write") as write:
                        with (
                            self.subTest(name=name, sending=sending),
                            self.assertRaises(Refused),
                        ):
                            if sending:
                                frames.ask("turn/start")
                            else:
                                frames.read()
                        write.assert_not_called()

    def test_control_notice(self):
        evidence = ThreadEvidence()
        args = dict(status="disabled", serverName="test", installationId="fixture")
        evidence.notice("remoteControl/status/changed", args)
        with self.assertRaises(Refused):
            evidence.notice(
                "remoteControl/status/changed", args | dict(status="connected")
            )
        with self.assertRaises(Refused):
            evidence.notice("configWarning", dict(summary=False))

    def test_nul_in_any_path(self):
        bad = "file\0name"
        for change in (
            CHANGE | dict(path=bad),
            CHANGE | dict(kind=dict(type="update", move_path=bad)),
        ):
            with self.assertRaises(Refused):
                begin(after_prompt(), PATCH | dict(changes=[change]))
            events = after_prompt()
            begin(events, PATCH)
            with self.assertRaises(Refused):
                events.record(
                    notice("item/fileChange/patchUpdated", itemId="f", changes=[change])
                )
        for fields in (
            dict(cwd=bad),
            dict(command=bad),
            dict(scriptPath=bad),
            dict(commandActions=[dict(type="listFiles", path=bad, command="ls")]),
        ):
            with self.assertRaises(Refused):
                begin(after_prompt(), COMMAND | fields)

    def test_start_cannot_include_completion(self):
        turn = dict(id="t", items=[], itemsView="notLoaded", status="inProgress")
        for end in (0, 5, False):
            for key in ("durationMs", "completedAt"):
                with self.assertRaises(Refused):
                    turn_record(turn | {key: end}, completed=False)
            for key in ("durationMs", "completedAtMs"):
                with self.assertRaises(Refused):
                    begin(after_prompt(), COMMAND | {key: end})

    def test_consistent_timing(self):
        for end in (0, False):
            with self.assertRaises(Refused):
                item_body(
                    dict(type="plan", text="", startedAtMs=1, completedAtMs=end), False
                )
        for fields in (dict(startedAt=6), dict(completedAt=4)):
            evidence = ThreadEvidence()
            evidence.turn_time(dict(startedAt=None))
            evidence.turn_time(dict(startedAt=5))
            with self.assertRaises(Refused):
                evidence.turn_time(fields)

    def test_envelope_and_nested_times_agree(self):
        fields = {"threadId": "t", "turnId": "a", "item": COMMAND}
        started = fields | {"startedAtMs": 5}
        for delta in ({"completedAtMs": 4}, {"completedAtMs": 6}, {"durationMs": 0}):
            with self.subTest(delta=delta), self.assertRaises(Refused):
                ThreadEvidence().notice("item/started", started | delta)
        for reported in (False, 4, 6):
            evidence = ThreadEvidence()
            evidence.notice("item/started", started)
            with self.subTest(reported=reported), self.assertRaises(Refused):
                evidence.notice(
                    "item/completed",
                    fields | {"startedAtMs": reported, "completedAtMs": 8},
                )
        evidence = ThreadEvidence()
        evidence.notice("item/started", started)
        evidence.notice("item/completed", started | {"completedAtMs": 5})

    def test_timing_order_independent(self):
        evidence = ThreadEvidence()
        evidence.turn_time({"completedAt": 5})
        evidence.turn_time({"startedAt": 5})
        with self.assertRaises(Refused):
            evidence.turn_time({"completedAt": 6})

    def test_item_envelope(self):
        fields = dict(threadId="t", turnId="a", item=COMMAND)
        for delta in (
            dict(startedAtMs=6),
            dict(completedAtMs=4),
            dict(completedAtMs=False),
        ):
            evidence = ThreadEvidence()
            evidence.notice("item/started", fields | dict(startedAtMs=5))
            with self.assertRaises(Refused):
                evidence.notice(
                    "item/completed",
                    fields | dict(completedAtMs=8, item=COMMAND | delta),
                )


if __name__ == "__main__":
    unittest.main()
