"""One native event stream, including messages sharing the same pipe read."""

import json
import subprocess as sp
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

A = Path(__file__).resolve().parent
sys.path[:0] = [str(A / "qualification"), str(A)]
from supervised.account import LoginTransition, sign_out, signed_in_event, signing_out
from supervised.frames import Frames
from supervised.session import Link
from test_supervised_order import after_prompt
from wire import Refused


def event(method, **fields):
    return {"method": method, "params": fields}


def wire(*records):
    return b"".join(json.dumps(r).encode() + b"\n" for r in records)


class Phase(unittest.TestCase):
    def setUp(self):
        proc = sp.Popen(["cat"], stdin=sp.PIPE, stdout=sp.PIPE, bufsize=0)
        self.addCleanup(proc.__exit__, None, None, None)
        self.rpc = Frames(proc, lambda: False, 3)
        self.rpc.observe = signed_in_event

    def test_unknown_capacity(self):
        for window in (
            {},
            dict(primary=None, secondary=None),
            dict(primary=False),
            dict(secondary={"usedPercent": 100}),
        ):
            notice = event("account/rateLimits/updated", rateLimits=window)
            self.rpc.buffer.extend(wire(notice))
            with patch("supervised.frames.os.write") as write:
                with self.assertRaises(Refused):
                    self.rpc.ask("turn/start")
                write.assert_not_called()

    def test_preexisting_change(self):
        for mode in ("chatgpt", None):
            notice = event("account/updated", authMode=mode, planType=None)
            self.rpc.buffer.extend(wire(notice))
            with patch("supervised.frames.os.write") as write:
                with self.assertRaises(Refused):
                    sign_out(self.rpc)
                self.assertIs(self.rpc.observe, signed_in_event)
                write.assert_not_called()

    def test_device_transition_is_bounded(self):
        update = event("account/updated", authMode="chatgpt", planType="plus")
        transition = LoginTransition()
        transition.observe(update)
        transition.completed = True
        routing = event(
            "account/updated",
            authMode="chatgpt",
            planType="plus",
            reason="workspaceRoutingReady",
        )
        transition.observe(routing)
        for invalid in (
            update,
            routing,
            event("account/login/completed", success=True),
            event("account/updated", authMode=None),
            event("account/updated", authMode="chatgpt", reason="unknown"),
        ):
            with self.assertRaises(Refused):
                transition.observe(invalid)
        with self.assertRaises(Refused):
            signed_in_event(routing)

    def test_logout_not_replayed(self):
        from supervised.session import Session

        owner = Session(self.rpc, ("fixture", "pro"))
        with patch("supervised.session.sign_out", side_effect=Refused) as signout:
            for _ in range(2):
                with self.assertRaises(Refused):
                    owner.logout()
            signout.assert_called_once()
            self.assertFalse(owner.closed)

    def test_logout(self):
        def write(_, data):
            frame = json.loads(bytes(data))
            if frame["method"] == "account/logout":
                self.assertIs(self.rpc.observe, signed_in_event)
                self.rpc.buffer.extend(
                    wire(
                        event("account/updated", authMode=None, planType=None),
                        dict(id=frame["id"], result={}),
                    )
                )
            else:
                self.assertEqual(frame["method"], "account/read")
                self.assertIs(self.rpc.observe, signing_out)
                self.rpc.buffer.extend(
                    wire(dict(id=frame["id"], result={"account": None}))
                )
            return len(data)

        with patch("supervised.frames.os.write", side_effect=write):
            sign_out(self.rpc)
        with self.assertRaises(Refused):
            self.rpc.observe(event("account/updated", authMode="chatgpt"))

    def test_turn_start_notification_before_response(self):
        turn = dict(id="turn", status="inProgress", itemsView="notLoaded", items=[])
        early = event("turn/started", turn=turn, threadId="thread")

        def write(_, data):
            self.rpc.buffer.extend(wire(early, dict(id=11, result={"turn": turn})))
            return len(data)

        with patch("supervised.frames.os.write", side_effect=write):
            self.assertEqual(self.rpc.ask("turn/start"), {"turn": turn})
        self.assertEqual(self.rpc.read(), early)
        self.assertFalse(self.rpc.early)


class Items(unittest.TestCase):
    def setUp(self):
        self.item = dict(type="agentMessage", id="one", text="answer")
        self.stream = Mock()
        self.link = Link(self.stream, "fixture", Mock())
        self.link.events = after_prompt()

    def read(self, kind, **fields):
        self.stream.read.return_value = event(
            kind, threadId="thread", turnId="turn", **fields
        )
        self.link.read()

    def test_bad_items(self):
        for kind in ("item/started", "item/completed"):
            for value in (
                False,
                None,
                {},
                [],
                self.item | {"id": ""},
                self.item | {"text": False},
                self.item | {"type": "fileChange"},
            ):
                with self.assertRaises(Refused):
                    self.read(kind, item=value)

    def test_order(self):
        with self.assertRaises(Refused):
            self.read("item/completed", item=self.item)
        self.read("item/started", item=self.item)
        with self.assertRaises(Refused):
            self.read("item/agentMessage/delta", itemId="other", delta="x")
        with self.assertRaises(Refused):
            self.read("turn/completed", turn={"items": [self.item]})
        self.read("item/agentMessage/delta", itemId="one", delta="x")
        self.read("item/completed", item=self.item)
        with self.assertRaises(Refused):
            self.read(
                "turn/completed", turn={"items": [self.item | {"text": "changed"}]}
            )
        self.read("turn/completed", turn={"items": [self.item]})


if __name__ == "__main__":
    unittest.main()
