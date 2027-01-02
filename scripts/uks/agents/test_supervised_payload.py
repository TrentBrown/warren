"""Validate nested native evidence and preserve in-service timeout readback."""

import json
import subprocess as sp
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

A = Path(__file__).resolve().parent
sys.path[:0] = [str(A / "qualification"), str(A)]
from supervised.frames import Frames
from supervised.thread_evidence import ThreadEvidence
from test_supervised_order import after_prompt, notice
from wire import Refused

COMMAND = dict(
    type="commandExecution",
    id="c",
    command="cat index.html",
    cwd="/work/A",
    commandActions=[
        dict(
            type="read",
            command="cat index.html",
            name="index.html",
            path="/work/A/index.html",
        )
    ],
)
CHANGE = dict(
    path="/work/A/index.html", kind=dict(type="update", move_path=None), diff="new"
)
PATCH = dict(type="fileChange", id="f", changes=[CHANGE])
COUNTS = dict(
    inputTokens=1,
    cachedInputTokens=0,
    outputTokens=1,
    reasoningOutputTokens=0,
    totalTokens=2,
)
USAGE = dict(last=COUNTS, total=COUNTS)


def begin(events, item):
    events.record(notice("item/started", item=item | dict(status="inProgress")))


def finish(events, item, **fields):
    events.record(
        notice("item/completed", item=item | dict(status="completed") | fields)
    )


class Payload(unittest.TestCase):
    def test_bad_change_at_every_stage(self):
        for change in (
            False,
            {},
            CHANGE | dict(path=False),
            CHANGE | dict(diff=0),
            CHANGE | dict(kind={"type": "update", "move_path": False}),
            CHANGE | dict(kind={"type": "other"}),
        ):
            events = after_prompt()
            bad = PATCH | dict(changes=[change])
            with self.assertRaises(Refused):
                begin(events, bad)
            begin(events, PATCH)
            with self.assertRaises(Refused):
                events.record(
                    notice("item/fileChange/patchUpdated", itemId="f", changes=[change])
                )
            with self.assertRaises(Refused):
                finish(events, bad)

    def test_immutable_inputs(self):
        for delta in (
            dict(command="pwd"),
            dict(cwd="/"),
            dict(processId="another"),
            dict(commandActions=[]),
            dict(source="unifiedExecStartup"),
        ):
            events = after_prompt()
            begin(events, COMMAND)
            with self.assertRaises(Refused):
                finish(events, COMMAND, **delta)
        events = after_prompt()
        begin(events, PATCH)
        with self.assertRaises(Refused):
            finish(events, PATCH, changes=[CHANGE | dict(diff="other")])

    def test_nested_actions(self):
        for value in (
            False,
            {},
            dict(type="read", command="cat"),
            dict(type="search", command="rg", query=[]),
        ):
            with self.assertRaises(Refused):
                begin(after_prompt(), COMMAND | dict(commandActions=[value]))
        for extra in (
            dict(exitCode=False),
            dict(exitCode=1),
            dict(durationMs=-1),
            dict(aggregatedOutput=False),
        ):
            events = after_prompt()
            begin(events, COMMAND)
            with self.assertRaises(Refused):
                finish(events, COMMAND, **extra)

    def test_concurrent_tools_and_patch_revision(self):
        events = after_prompt()
        begin(events, COMMAND)
        begin(events, PATCH)
        newer = [CHANGE | dict(diff="updated")]
        events.record(notice("item/fileChange/patchUpdated", itemId="f", changes=newer))
        finish(events, PATCH, changes=newer)
        finish(events, COMMAND, status="failed", exitCode=2, aggregatedOutput="failed")
        self.assertFalse(events.active)

    def test_usage(self):
        evidence = ThreadEvidence()
        evidence.uid = "pod"
        fields = dict(threadId="thread", turnId="turn")
        method = "thread/tokenUsage/updated"
        evidence.notice(method, fields | dict(tokenUsage=USAGE))
        for usage in (
            False,
            {},
            USAGE | dict(last=[]),
            USAGE | dict(total={}),
            USAGE | dict(modelContextWindow=False),
        ):
            with self.assertRaises(Refused):
                evidence.notice(method, fields | dict(tokenUsage=usage))
        for bucket in ("last", "total"):
            for key in (*COUNTS, "cacheWriteInputTokens"):
                for value in (None, False, -1, 2**63):
                    bad = USAGE | {bucket: COUNTS | {key: value}}
                    with self.assertRaises(Refused):
                        evidence.notice(method, fields | dict(tokenUsage=bad))
        with self.assertRaises(Refused):
            evidence.notice(method, dict(threadId="thread", tokenUsage=USAGE))

    def test_usage_before_and_after_reply(self):
        with sp.Popen(["cat"], stdin=sp.PIPE, stdout=sp.PIPE, bufsize=0) as proc:
            for early in (True, False):
                frames = Frames(proc, lambda: False, 3)
                frames.bindings.uid = "pod"
                bad = notice(
                    "thread/tokenUsage/updated",
                    threadId="t",
                    turnId="job",
                    tokenUsage=False,
                )
                reply = dict(id=11, result={})
                for frame in [bad, reply] if early else [reply, bad]:
                    frames.buffer.extend(json.dumps(frame).encode() + b"\n")
                with patch.object(frames, "send"), self.assertRaises(Refused):
                    frames.ask("environment/status")
                    frames.idle_notice()

    def test_utf8_in_every_frame(self):
        with sp.Popen(["cat"], stdin=sp.PIPE, stdout=sp.PIPE, bufsize=0) as proc:
            for value in ("\ud800", {"\udfff": 1}, ["\udc00"]):
                for obj in (
                    dict(id=1, result=dict(x=value)),
                    notice("configWarning", extra=value),
                ):
                    frames = Frames(proc, lambda: False, 3)
                    frames.buffer.extend(json.dumps(obj).encode() + b"\n")
                    with self.assertRaises(UnicodeEncodeError):
                        frames.incoming()
            frames = Frames(proc, lambda: False, 3)
            frames.buffer.extend(b'{"id":1,"result":{"text":"\\ud83d\\ude03"}}\n')
            self.assertEqual(frames.incoming()["result"]["text"], "😃")

    def test_nested_non_tool_records(self):
        for bad in (
            False,
            dict(step="plan", status="unknown"),
            dict(step=False, status="pending"),
        ):
            with self.assertRaises(Refused):
                after_prompt().record(notice("turn/plan/updated", plan=[bad]))
        for key in ("content", "summary"):
            with self.assertRaises(Refused):
                after_prompt().record(
                    notice(
                        "item/started",
                        item=dict(type="reasoning", id="r") | {key: [False]},
                    )
                )


if __name__ == "__main__":
    unittest.main()
