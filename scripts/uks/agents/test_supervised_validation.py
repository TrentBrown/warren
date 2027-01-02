"""Native turn bounds and sign-in fields at the supervised admission boundary."""

import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

A = Path(__file__).resolve().parent
sys.path[:0] = [str(A / "qualification"), str(A)]
import test_supervised_contract as contract
from supervised import session
from supervised.account import LoginTransition, sign_in
from supervised.thread_evidence import ThreadEvidence
from wire import Refused

SECOND = 1_800_000_000
BASE = SECOND * 1000
DEVICE = {
    "type": "chatgptDeviceCode",
    "verificationUrl": "https://auth.openai.com/device",
    "loginId": "fixture",
    "userCode": "ABCD-EFGH",
}


def item_event(item, start=None, end=None):
    fields = {"threadId": "t", "turnId": "job", "item": item}
    if start is not None:
        return contract.notice("item/started", **fields, startedAtMs=BASE + start)
    return contract.notice("item/completed", **fields, completedAtMs=BASE + end)


def turn_events(first, last):
    prompt = contract.user([contract.TEXT])
    answer = {"id": "answer", "type": "agentMessage", "text": "done"}
    turn = contract.TURN | {"startedAt": SECOND}
    summary = turn | {
        "status": "completed",
        "itemsView": "summary",
        "items": [answer],
        "completedAt": SECOND + 1,
    }
    return [
        contract.notice("turn/started", threadId="t", turn=turn),
        item_event(prompt, start=first),
        item_event(prompt, end=100),
        item_event(answer, start=500),
        item_event(answer, end=last),
        contract.notice("turn/completed", threadId="t", turn=summary),
    ]


class TurnBounds(unittest.TestCase):
    def test_both_reply_orders(self):
        for early in (False, True):
            contract.Contract.exercise(early=early, turn=turn_events(0, 1999))
            for first, last in ((-1, 1000), (0, 2000), (0, 9000)):
                events = turn_events(first, last)
                if last == 9000:
                    events[-1]["params"]["turn"]["durationMs"] = 1000
                with (
                    self.subTest(early=early, first=first, last=last),
                    self.assertRaises(Refused),
                ):
                    contract.Contract.exercise(early=early, turn=events)

    def test_late_bounds_cover_all_parallel_items(self):
        for first, last in ((0, 1999), (-1, 1999), (0, 2000)):
            evidence = ThreadEvidence()
            a = {"type": "plan", "id": "a", "text": "plan"}
            b = {"type": "agentMessage", "id": "b", "text": "answer"}
            for event in (
                item_event(a, start=first),
                item_event(b, start=300),
                item_event(a, end=last),
                item_event(b, end=500),
            ):
                evidence.notice(event["method"], event["params"])
            if first < 0 or last >= 2000:
                with self.assertRaises(Refused):
                    evidence.turn_time({"completedAt": SECOND + 1})
                    evidence.turn_time({"startedAt": SECOND})
            else:
                evidence.turn_time({"completedAt": SECOND + 1})
                evidence.turn_time({"startedAt": SECOND})

    def test_subsecond_turn(self):
        evidence = ThreadEvidence()
        evidence.turn_time({"startedAt": SECOND})
        for event in turn_events(0, 999)[1:-1]:
            evidence.notice(event["method"], event["params"])
        evidence.turn_time({"completedAt": SECOND})


class DeviceValidation(unittest.TestCase):
    def reject(self, pending):
        private, rpc = Mock(), Mock()
        rpc.ask.side_effect = [{"account": None}, pending]
        rpc.read.return_value = contract.notice(
            "account/login/completed", loginId="fixture", success=False
        )
        transition = LoginTransition()
        with self.assertRaises(Refused):
            sign_in(rpc, private, transition)
        self.assertTrue(transition.attempted)
        private.device.assert_not_called()
        private.approve_subscription.assert_not_called()
        rpc.read.assert_not_called()

    def test_device_fields(self):
        for key in ("userCode", "loginId", "verificationUrl"):
            for value in (
                "   ",
                "",
                None,
                False,
                "\t",
                "a b",
                " x",
                "x ",
                "x\x00",
                "x\n",
                "x" * 513,
            ):
                with self.subTest(key=key, value=value):
                    self.reject(DEVICE | {key: value})
            with self.subTest(missing=key):
                self.reject({k: v for k, v in DEVICE.items() if k != key})

    def test_blank_code_still_logs_out(self):
        private, rpc = Mock(), Mock()
        rpc.ask.side_effect = [
            {"account": None},
            DEVICE | {"userCode": "   "},
            {},
            {"account": None},
        ]
        with (
            patch.object(session, "command"),
            patch.object(session, "child") as child,
            patch.object(session, "Frames", return_value=rpc),
        ):
            child.return_value.__enter__.return_value.poll.return_value = None
            with self.assertRaises(Refused), session.authenticated(None, private):
                self.fail("Invalid challenge admitted")
        self.assertEqual(
            [call.args[0] for call in rpc.ask.call_args_list],
            ["account/read", "account/login/start", "account/logout", "account/read"],
        )
        private.device.assert_not_called()
        private.approve_subscription.assert_not_called()

    def test_display_values(self):
        self.reject(DEVICE | {"type": "other"})
        self.reject(DEVICE | {"verificationUrl": "https://auth.openai.com/a\\b"})
        self.reject(DEVICE | {"userCode": "é"})
        for url in (
            "https://auth.openai.com.invalid/device",
            DEVICE["verificationUrl"] + " ",
            "https://auth.openai.com/a b",
        ):
            with self.subTest(url=url):
                self.reject(DEVICE | {"verificationUrl": url})


if __name__ == "__main__":
    unittest.main()
