"""Regressions for authorization changes and malformed native evidence."""

import json
import os
import select
import subprocess as sp
import sys
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

A = Path(__file__).resolve().parent
sys.path[:0] = [str(A / "qualification"), str(A)]
import test_supervised_contract as contract
from supervised.account import identity, signed_in_event
from supervised.frames import Frames
from test_qualification import JOB, UID, local_target
from transport import Driver
from wire import Refused


def encode(**frame):
    return json.dumps(frame).encode() + b"\n"


class Boundaries(unittest.TestCase):
    def test_identity_requires_visible_unpadded_text(self):
        rpc = Mock()
        base = {"type": "chatgpt", "planType": "pro"}
        for value in (
            None,
            "",
            "  ",
            "\t",
            "\u200b",
            " user@example.invalid",
            "user@example.invalid ",
        ):
            rpc.ask.return_value = {"account": base | {"email": value}}
            with self.subTest(value=value), self.assertRaises(Refused):
                identity(rpc)

    def test_prompt_precedes_output_across_reply(self):
        def started(item, stamp):
            return contract.notice(
                "item/started", threadId="t", turnId="job", item=item, startedAtMs=stamp
            )

        def completed(item, stamp):
            return contract.notice(
                "item/completed",
                threadId="t",
                turnId="job",
                item=item,
                completedAtMs=stamp,
            )

        prompt = contract.user([contract.TEXT])
        first = {"type": "agentMessage", "id": "a", "text": "answer"}
        second = {"type": "plan", "id": "b", "text": "plan"}
        prefix = [started(prompt, 8000), completed(prompt, 9000)]
        for early in (True, False):
            for stamp in (6000, 8999):
                with self.subTest(early=early, stamp=stamp), self.assertRaises(Refused):
                    contract.Contract.exercise(
                        early=early,
                        turn=[
                            *prefix,
                            started(first, stamp),
                            completed(first, stamp + 1000),
                        ],
                    )
            # Equal millisecond boundaries and overlapping items are valid.
            contract.Contract.exercise(
                early=early,
                turn=[
                    *prefix,
                    started(first, 9000),
                    started(second, 9001),
                    completed(second, 9002),
                    completed(first, 9003),
                ],
            )

    def test_buffered_refusal(self):
        for split in (0, 8, None):
            with sp.Popen(["cat"], stdin=sp.PIPE, stdout=sp.PIPE, bufsize=0) as proc:
                frames = Frames(proc, lambda: False, 3)
                frames.observe = signed_in_event
                frames.buffer.extend(
                    encode(id=11, result={"ordinaryUsageAllowed": True})
                )
                event = encode(
                    method="account/rateLimits/updated",
                    params={"rateLimits": {"primary": {"usedPercent": 100}}},
                )
                frames.buffer.extend(event[:split])
                if split is not None:
                    proc.stdin.write(event[split:])
                    self.assertTrue(select.select([proc.stdout], [], [], 2)[0])
                self.assertTrue(frames.incoming()["result"]["ordinaryUsageAllowed"])
                with patch("supervised.frames.os.write", wraps=os.write) as send:
                    with self.assertRaises(Refused):
                        frames.ask("turn/start")
                    send.assert_not_called()

    def test_stop_during_command(self):
        for action in ("serve", "check"):
            stop = threading.Event()

            def prepare(op):
                self.assertEqual(action, op)
                stop.set()
                return ["never"]

            target = local_target()
            target.command.side_effect = prepare
            driver = Driver(Mock(), target)
            driver.uid, driver.job = UID, JOB
            with patch("transport.child") as launch:
                with self.assertRaises(Refused):
                    if action == "serve":
                        with driver.loopback("fixture", stop.is_set):
                            self.fail()
                    else:
                        driver.turn_verified = driver.closed = True
                        driver.stopped = stop.is_set
                        driver.check(JOB, UID)
                self.assertTrue(stop.is_set())
                launch.assert_not_called()

    def test_turn_collection(self):
        message = {"id": "last", "type": "agentMessage", "text": "done"}
        record = dict(
            status="completed", itemsView="summary", id="turn", items=[message]
        )

        def packet(**changes):
            return encode(
                method="turn/completed",
                params={"threadId": "thread", "turn": record | changes},
            )

        with sp.Popen(["cat"], stdin=sp.PIPE, stdout=sp.PIPE, bufsize=0) as proc:
            frames = Frames(proc, lambda: False, 3)
            for items in (
                False,
                None,
                {},
                [],
                [False],
                [message, message],
                [message | {"id": ""}],
                [message | {"type": "userMessage"}],
                [message | {"text": False}],
            ):
                frames.buffer.extend(packet(items=items))
                with self.assertRaises(Refused):
                    frames.read()
            frames.buffer.extend(packet())
            self.assertEqual(frames.read()["params"]["turn"], record)


if __name__ == "__main__":
    unittest.main()
