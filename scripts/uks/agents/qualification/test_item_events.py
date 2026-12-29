"""Notifications and responder proof must describe the same successful turn."""

import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from host import Client
from item_events import ORDER, Items
from wire import Refused

CONN = SimpleNamespace(thread="thread", turn="turn")
CALLS = ["1", "2", "3", "4"]
SUMMARY = {
    "itemsView": "summary",
    "status": "completed",
    "items": [{"type": "agentMessage", "id": "5", "text": "verified"}],
}


def events():
    for i, kind in enumerate(ORDER):
        for phase in ("started", "completed"):
            item = {"type": kind, "id": str(i)}
            if 0 < i < 5:
                item["status"] = "inProgress" if phase == "started" else "completed"
                if phase == "completed" and kind == "commandExecution":
                    item["exitCode"] = 0
            yield {
                "method": "item/" + phase,
                "params": {"threadId": "thread", "turnId": "turn", "item": item},
            }


def observe(frames):
    items = Items()
    for f in frames:
        items.record(f, CONN)
    return items


class Notifications(unittest.TestCase):
    def test_full_success_and_receipt(self):
        items = observe(events())
        items.finish(SUMMARY, CALLS)
        for bad in (CALLS[::-1], CALLS[:3], ["wrong", *CALLS[1:]]):
            with self.assertRaises(Refused):
                items.finish(SUMMARY, bad)

    def test_failed_or_conflicting_tool(self):
        for index in range(2, 10):
            for fault in (
                {"status": "failed"},
                {"status": "interrupted"},
                {"exitCode": 1},
                {"exitCode": False},
                {"error": "failure"},
                {"id": "0"},
            ):
                frames = list(events())
                frames[index]["params"]["item"].update(fault)
                with self.subTest(index=index, fault=fault), self.assertRaises(Refused):
                    observe(frames).finish(SUMMARY, CALLS)

    def exercise(self, frames):
        conn = Mock(thread=CONN.thread, turn=CONN.turn, uid="worker")
        conn.request.side_effect = lambda frame: frame
        client = Client(Mock(), conn, Mock())
        client.rpc = Mock(return_value={"result": {"turn": {"items": []}}})
        end = {"method": "turn/completed", "params": {"turn": SUMMARY}}
        client.read = Mock(side_effect=[*frames, end])
        with tempfile.TemporaryDirectory() as root:
            directory = Path(root)
            (directory / "verified").write_text(
                '{"uid":"worker","calls":["1","2","3","4"]}'
            )
            client.exercise(directory)
        conn.completed.assert_called_once_with(end)

    def test_client_will_not_credit_contradictory_completion(self):
        self.exercise(events())
        frames = list(events())
        frames[7]["params"]["item"].update(status="failed", exitCode=1)
        with self.assertRaises(Refused):
            self.exercise(frames)

    def test_missing_duplicate_and_misbound(self):
        for index in range(12):
            frames = list(events())
            for bad in (
                frames[:index] + frames[index + 1 :],
                frames[: index + 1] + frames[index:],
            ):
                with self.assertRaises(Refused):
                    observe(bad).finish(SUMMARY, CALLS)
            frames[index]["params"]["turnId"] = "other"
            with self.assertRaises(Refused):
                observe(frames)

    def test_summary_cannot_override_failures(self):
        items = observe(events())
        for fault in (
            {"status": "failed"},
            {"exitCode": 1},
            {"text": "failed"},
            {"id": "wrong"},
        ):
            with self.assertRaises(Refused):
                items.finish(dict(SUMMARY, items=[SUMMARY["items"][0] | fault]), CALLS)


if __name__ == "__main__":
    unittest.main()
