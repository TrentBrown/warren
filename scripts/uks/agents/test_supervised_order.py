"""Check identical evidence before, during and after native response boundaries."""

import json
import subprocess as sp
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

A = Path(__file__).resolve().parent
sys.path[:0] = [str(A / "qualification"), str(A)]
from supervised.account import sign_in
from supervised.frames import Frames
from supervised.turn_record import TurnEvents, turn_record
from wire import Refused


def notice(method, **params):
    return dict(method=method, params=params)


def after_prompt():
    stream = TurnEvents("approved")
    user = dict(
        type="userMessage", id="user", content=[dict(type="text", text="approved")]
    )
    for method in ("item/started", "item/completed"):
        stream.record(notice(method, item=user))
    return stream


class Order(unittest.TestCase):
    def setUp(self):
        proc = sp.Popen(["cat"], stdin=sp.PIPE, stdout=sp.PIPE, bufsize=0)
        self.addCleanup(proc.__exit__, None, None, None)
        self.rpc = Frames(proc, lambda: False, 4)
        self.thread = "one"
        self.rpc.bindings.uid = "fixture"
        self.active = dict(
            id="turn", status="inProgress", itemsView="notLoaded", items=[]
        )
        self.started = notice("turn/started", threadId=self.thread, turn=self.active)
        self.failed = notice(
            "thread/status/changed", threadId="other", status=dict(type="idle")
        )

    def place(self, *events):
        for event in events:
            self.rpc.buffer.extend(json.dumps(event).encode() + b"\n")

    def test_bad_capacity_before_device_reply(self):
        quota = notice("account/rateLimits/updated", rateLimits=False)
        private = self.refused_login(quota)
        private.device.assert_not_called()

    def test_late_turn_start_reply(self):
        final = {"type": "agentMessage", "text": "done", "id": "answer"}
        completed = self.active | {
            "status": "completed",
            "itemsView": "summary",
            "items": [final],
            "completedAt": 10,
        }

        def write(_, data):
            self.place(
                self.started,
                notice("turn/completed", threadId=self.thread, turn=completed),
                {"id": 11, "result": {"turn": self.active | dict(startedAt=11)}},
            )
            return len(data)

        with (
            patch("supervised.frames.os.write", side_effect=write),
            self.assertRaises(Refused),
        ):
            self.rpc.ask("turn/start", threadId=self.thread)

    def test_login_terminal(self):
        self.refused_login()

    def refused_login(self, *before_reply):
        private = Mock()
        seen = []

        def write(_, data):
            frame = json.loads(bytes(data))
            seen.append(frame["method"])
            if frame["method"] == "account/read":
                self.place(dict(id=frame["id"], result={"account": None}))
            else:
                self.place(
                    *before_reply,
                    dict(
                        id=frame["id"],
                        result=dict(
                            type="chatgptDeviceCode",
                            loginId="login",
                            userCode="test",
                            verificationUrl="https://auth.openai.com/device",
                        ),
                    ),
                    notice("account/login/completed", loginId="login", success=True),
                    notice("account/login/completed", loginId="login", success=False),
                )
            return len(data)

        with (
            patch("supervised.frames.os.write", side_effect=write),
            self.assertRaises(Refused),
        ):
            sign_in(self.rpc, private)
        self.assertEqual(seen, ["account/read", "account/login/start"])
        return private

    def test_during_start(self):
        def write(_, data):
            self.place(
                self.started, self.failed, dict(id=11, result={"turn": self.active})
            )
            return len(data)

        with (
            patch("supervised.frames.os.write", side_effect=write),
            self.assertRaises(Refused),
        ):
            self.rpc.ask("turn/start", threadId=self.thread)

    def test_early_notice_replay(self):
        other = notice(
            "thread/status/changed",
            threadId=self.thread,
            status=dict(type="active", activeFlags=[]),
        )

        def write(_, data):
            self.place(self.started, other, dict(id=11, result={"turn": self.active}))
            return len(data)

        with patch("supervised.frames.os.write", side_effect=write):
            self.rpc.ask("turn/start", threadId=self.thread)
        self.assertEqual(self.rpc.read(), self.started)
        self.assertEqual(self.rpc.read(), other)
        self.place(self.failed)
        with self.assertRaises(Refused):
            self.rpc.read()

    def test_conflicting_nested_and_flat_ids(self):
        self.place(
            notice("thread/started", threadId=self.thread, thread={"id": "other"})
        )
        with self.assertRaises(Refused):
            self.rpc.read()

    def test_queued_between_rpcs(self):
        self.rpc.bindings.check(dict(threadId=self.thread))
        self.place(self.failed)
        with patch("supervised.frames.os.write") as write, self.assertRaises(Refused):
            self.rpc.ask("environment/status")
        write.assert_not_called()

    def test_item_and_summary_apply_same_rules(self):
        base = dict(type="agentMessage", text="done", id="answer")
        for invalid in (
            dict(exitCode=1),
            dict(status="failed"),
            dict(error="bad"),
            dict(phase="unknown"),
        ):
            bad = base | invalid
            stream = after_prompt()
            stream.record(notice("item/started", item=base))
            with self.assertRaises(Refused):
                stream.record(notice("item/completed", item=bad))
            with self.assertRaises(Refused):
                turn_record(
                    self.active
                    | dict(status="completed", itemsView="summary", items=[bad]),
                    completed=True,
                )

    def test_conflicting_phase(self):
        item = dict(type="agentMessage", text="done", id="answer", phase="commentary")
        stream = after_prompt()
        for method in ("item/started", "item/completed"):
            stream.record(notice(method, item=item))
        with self.assertRaises(Refused):
            stream.record(
                notice(
                    "turn/completed",
                    turn={"items": [item | dict(phase="final_answer")]},
                )
            )


if __name__ == "__main__":
    unittest.main()
