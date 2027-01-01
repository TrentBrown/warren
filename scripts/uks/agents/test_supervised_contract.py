"""Exercise the single-assignment contract across native reply boundaries."""

import json
import subprocess as sp
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

A = Path(__file__).resolve().parent
sys.path[:0] = [str(A / "qualification"), str(A)]
from supervised.frames import Frames
from supervised.session import Link
from supervised.turn_record import TurnEvents, message_text
from wire import Refused

ROOT = "/work/A"
WORKER = {"environmentId": "pod", "cwd": ROOT}
PLACED = WORKER | {"runtimeWorkspaceRoots": [ROOT]}
THREAD = dict(
    id="t",
    ephemeral=True,
    cwd=ROOT,
    environments=[PLACED],
    turns=[],
    status={"type": "idle"},
)
REPLY = dict(
    thread=THREAD, cwd=ROOT, runtimeWorkspaceRoots=[ROOT], approvalPolicy="never"
)
TURN = dict(id="job", status="inProgress", itemsView="notLoaded", items=[])
TEXT = dict(type="text", text="approved")


def notice(method, **params):
    return dict(method=method, params=params)


def user(content, key="u"):
    return dict(type="userMessage", id=key, content=content)


class Contract(unittest.TestCase):
    def exercise(self, start=False, early=False, turn=False, reply=REPLY):
        # read() drains events after an acknowledgement. rpc() drains earlier
        # ones itself and replays buffered turn events to the same consumer.
        with sp.Popen(["cat"], stdin=sp.PIPE, stdout=sp.PIPE, bufsize=0) as proc:
            stream = Frames(proc, lambda: False, 3)
            link = Link(stream, "pod", lambda: None)

            def exchange(method, result, event, **fields):
                notices = event if isinstance(event, list) else [event] if event else []

                def write(_, data):
                    request = json.loads(bytes(data))
                    response = {"id": request["id"], "result": result}
                    records = [*notices, response] if early else [response, *notices]
                    for record in records:
                        stream.buffer.extend(json.dumps(record).encode() + b"\n")
                    return len(data)

                with patch("supervised.frames.os.write", side_effect=write):
                    link.rpc(
                        dict(
                            method=method,
                            id=1,
                            params=dict(environments=[WORKER], **fields),
                        )
                    )
                for _ in notices:
                    if method == "turn/start":
                        link.read()
                    elif not early:
                        stream.idle_notice()

            exchange("thread/start", reply, start, cwd=ROOT)
            exchange("turn/start", dict(turn=TURN), turn, threadId="t", input=[TEXT])

    def test_placement(self):
        for early in (True, False):
            self.exercise(notice("thread/started", thread=THREAD), early)
            for change in (
                {"environmentId": "other"},
                {"cwd": "/other"},
                {"runtimeWorkspaceRoots": ["/"]},
            ):
                bad = THREAD | dict(environments=[PLACED | change])
                with self.subTest(early=early, change=change):
                    with self.assertRaises(Refused):
                        self.exercise(notice("thread/started", thread=bad), early)
                    with self.assertRaises(Refused):
                        self.exercise(reply=REPLY | dict(thread=bad))
                    with self.assertRaises(Refused):
                        self.exercise(
                            early=early,
                            turn=notice(
                                "thread/settings/updated",
                                threadId="t",
                                threadSettings=bad | dict(approvalPolicy="never"),
                            ),
                        )

    def test_status(self):
        for early in (True, False):

            def status(value):
                return notice("thread/status/changed", threadId="t", status=value)

            self.exercise(
                early=early, turn=status({"type": "active", "activeFlags": []})
            )
            for invalid in (
                False,
                None,
                {},
                {"type": "notLoaded"},
                {"type": "systemError"},
                {"type": "active"},
                {"type": "active", "activeFlags": ["waitingOnApproval"]},
                {"type": "idle", "activeFlags": []},
                {"type": "idle", "error": "failure"},
            ):
                with (
                    self.subTest(early=early, invalid=invalid),
                    self.assertRaises(Refused),
                ):
                    self.exercise(early=early, turn=status(invalid))

    def test_prompt_precedes_output_across_reply(self):
        def started(item, stamp):
            return notice(
                "item/started", threadId="t", turnId="job", item=item, startedAtMs=stamp
            )

        def completed(item, stamp):
            return notice(
                "item/completed",
                threadId="t",
                turnId="job",
                item=item,
                completedAtMs=stamp,
            )

        prompt = user([TEXT])
        first = {"type": "agentMessage", "id": "a", "text": "answer"}
        second = {"type": "plan", "id": "b", "text": "plan"}
        prefix = [started(prompt, 8000), completed(prompt, 9000)]
        for early in (True, False):
            for stamp in (6000, 8999):
                with self.subTest(early=early, stamp=stamp), self.assertRaises(Refused):
                    self.exercise(
                        early=early,
                        turn=[
                            *prefix,
                            started(first, stamp),
                            completed(first, stamp + 1000),
                        ],
                    )
            # Equal millisecond boundaries and overlapping items are valid.
            self.exercise(
                early=early,
                turn=[
                    *prefix,
                    started(first, 9000),
                    started(second, 9001),
                    completed(second, 9002),
                    completed(first, 9003),
                ],
            )

    def test_echo_across_reply(self):
        for early in (True, False):
            for content in ([TEXT], [TEXT | dict(text_elements=[])]):
                self.exercise(
                    early=early,
                    turn=notice(
                        "item/started",
                        threadId="t",
                        turnId="job",
                        startedAtMs=1,
                        item=user(content),
                    ),
                )
            with self.assertRaises(Refused):
                self.exercise(
                    early=early,
                    turn=notice(
                        "item/started",
                        threadId="t",
                        turnId="job",
                        startedAtMs=1,
                        item=user([TEXT | dict(text="other")]),
                    ),
                )

    def test_exact_input(self):
        for bad in (
            [False],
            [],
            [TEXT, TEXT],
            [TEXT | dict(text="approved\n")],
            [TEXT | dict(text_elements=[{}])],
            [TEXT | dict(type="image")],
            [TEXT | dict(image="extra")],
            [TEXT | dict(text=None)],
        ):
            for start in (True, False):
                events = TurnEvents("approved")
                if not start:
                    events.record(notice("item/started", item=user([TEXT])))
                with self.subTest(bad=bad, start=start), self.assertRaises(Refused):
                    events.record(
                        notice(
                            "item/started" if start else "item/completed",
                            item=user(bad),
                        )
                    )

    def test_one_paired_user_before_output(self):
        events = TurnEvents(message_text([TEXT]))
        answer = dict(id="a", type="agentMessage", text="done")
        with self.assertRaises(Refused):
            events.record(notice("item/started", item=answer))
        events.record(notice("item/started", item=user([TEXT])))
        with self.assertRaises(Refused):
            events.record(notice("item/started", item=user([TEXT], "u2")))
        events.record(
            notice("item/completed", item=user([TEXT | dict(text_elements=[])]))
        )
        with self.assertRaises(Refused):
            events.record(notice("item/started", item=user([TEXT], "u2")))
        for method in ("item/started", "item/completed"):
            events.record(notice(method, item=answer))
        events.record(notice("turn/completed", turn=dict(items=[answer])))


if __name__ == "__main__":
    unittest.main()
