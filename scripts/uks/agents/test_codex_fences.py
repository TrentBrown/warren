"""Replay, lost client and overlapping approval regression cases."""

import sys
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from codex_controller import own, request
from codex_fixtures import CAPS, Project, Worker, approval, complete, open_thread, turn
from codex_history import replay
from codex_protocol import APPROVAL, CWD
from wire import Refused


def answer(ticket, decision="accept"):
    return dict(id=ticket, result=dict(decision=decision))


class Fences(Project):
    def setUp(self):
        super().setUp()
        self.job = request(self.store, "one", self.base)
        self.worker = Worker(self.store)

    def owner(self):
        return own(self.store, self.job, self.worker)

    def test_conflicting_approval(self):
        with self.owner() as owner:
            owner.start(CAPS)
            c = open_thread(owner)
            turn(c)
            key = approval(c)
            for extra in [dict(error={}), dict(method="anything"), dict(params={})]:
                with self.assertRaises(Refused):
                    c.decision(dict(answer(key), **extra))
            self.assertEqual(c.decision(answer(key, "decline")), answer(8, "decline"))
            for rid, item in [(8, "item"), (9, "item"), (8, "other")]:
                with self.assertRaises(Refused):
                    c.approval(
                        dict(
                            method=APPROVAL,
                            id=rid,
                            params=dict(
                                itemId=item, startedAtMs=2, threadId=c.thread, turnId=c.turn
                            ),
                        )
                    )
            with self.assertRaises(Refused):
                c.decision(answer(key))

    def test_duplicate_turn_after_handoff(self):
        with self.owner() as owner:
            self.prepare(owner)
        with self.owner() as owner:
            c = open_thread(owner, "direct")
            with self.assertRaises(Refused):
                turn(c)
            with self.assertRaises(Refused):
                complete(c)
        with self.owner() as owner:
            with self.assertRaises(Refused):
                owner.deliver(lambda *_: True)
            owner.reconcile()

    def test_busy_resume(self):
        with self.owner() as owner:
            self.prepare(owner)
            c = owner.attach("direct")
            tid = owner.binding()["thread"]
            c.request(dict(id=1, method="thread/resume", params=dict(threadId=tid, cwd=CWD)))
            for status in ["active", "idle"]:
                thread = dict(id=tid, cwd=CWD, environments=[], status=dict(type=status))
                with self.assertRaises(Refused):
                    c.response(dict(id=1, result=dict(thread=thread)))
            with self.assertRaises(Refused):
                turn(c, "two")
        with self.owner() as owner:
            with self.assertRaises(Refused):
                owner.attach("direct")
            owner.reconcile()

    def test_failed_start_cannot_complete(self):
        for index, status in enumerate(
            [dict(status="failed"), dict(status="inProgress", error={}), {}]
        ):
            job = request(self.store, "job" + str(index), self.base)
            with own(self.store, job, self.worker) as owner:
                owner.start(CAPS)
                c = open_thread(owner)
                args = dict(threadId=c.thread, input=[dict(type="text", text="test")])
                c.request(dict(id=2, method="turn/start", params=args))
                for flags in [status, dict(status="inProgress")]:
                    with self.assertRaises(Refused):
                        c.response(dict(id=2, result=dict(turn=dict(id="bad", **flags))))
                with self.assertRaises(Refused):
                    c.completed(
                        dict(
                            method="turn/completed",
                            params=dict(threadId=c.thread, turn=dict(id="bad", status="completed")),
                        )
                    )
                self.assertEqual(owner.binding()["stage"], "interrupted")
                owner.reconcile()

    def test_transport_loss(self):
        for mode in ["loss", "detach"]:
            job = request(self.store, mode, self.base)
            with own(self.store, job, self.worker) as owner:
                self.prepare(owner)
                c = open_thread(owner, "direct")
                turn(c, "second")
                key = approval(c)
                if mode == "loss":
                    c.transport_lost()
                else:
                    with self.assertRaises(Refused):
                        c.detach()
                for action in [lambda: c.decision(answer(key)), lambda: complete(c), c.detach]:
                    with self.assertRaises(Refused):
                        action()
            with own(self.store, job, self.worker) as owner:
                with self.assertRaises(Refused):
                    owner.attach("t3")
                with self.assertRaises(Refused):
                    owner.deliver(lambda *_: True)
                self.assertTrue(self.store.get(job)["reserved"])
                owner.reconcile()
                self.assertTrue(self.store.get(job)["account_pending"])

    def test_reconciliation_retires_inflight_client(self):
        with self.owner() as owner:
            owner.start(CAPS)
            c = open_thread(owner)
            args = dict(threadId=c.thread, input=[dict(type="text", text="test")])
            c.request(dict(id=2, method="turn/start", params=args))
            late = dict(id=2, result=dict(turn=dict(id="late", status="inProgress")))
            history = (self.root, "first", self.repo, self.job)
            self.store.cancel(self.job)
            owner.reconcile()
            before = replay(*history)
            self.assertEqual(before[-1]["event"], "cancelled")
            self.assertIsNone(owner.active)
            self.assertIsNone(owner.binding()["attachment"])
            for action in [
                c.transport_lost,
                c.detach,
                lambda: c.response(late),
                lambda: c.mark("idle", "completed"),
            ]:
                with self.assertRaises(Refused):
                    action()
                self.assertEqual(owner.binding()["stage"], "closed")
                self.assertEqual(replay(*history), before)

    def test_parallel_approvals(self):
        barrier = threading.Barrier(2)
        tickets = {}

        def run(key):
            with self.fresh() as ld:
                job = request(ld, key, self.base)
                with own(ld, job, Worker(ld)) as owner:
                    owner.start(CAPS)
                    c = open_thread(owner)
                    turn(c)
                    tickets[key] = approval(c)
                    barrier.wait(5)
                    with self.assertRaises(Refused):
                        c.decision(answer(tickets["b" if key == "a" else "a"]))
                    self.assertEqual(
                        c.decision(answer(tickets[key], "decline")), answer(8, "decline")
                    )
                    complete(c)
                    c.detach()
                    owner.reconcile()
                    return c.uid

        with ThreadPoolExecutor(2) as pool:
            self.assertEqual(len(set(pool.map(run, ["a", "b"]))), 2)


if __name__ == "__main__":
    unittest.main()
