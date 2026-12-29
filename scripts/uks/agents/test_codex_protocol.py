"""Admission, live connection fencing and client-independent replay."""

import json
import subprocess
import sys
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from codex_controller import own, request
from codex_fixtures import (
    CAPS,
    PRIVATE,
    Project,
    Worker,
    approval,
    complete,
    open_thread,
    turn,
)
from codex_history import replay
from codex_protocol import CWD
from wire import Refused


def answer(ticket, decision="accept"):
    return dict(id=ticket, result=dict(decision=decision))


class Clients(Project):
    @contextmanager
    def fresh(self, project="first"):
        ld = self.connect(project)
        with closing(ld.db):
            yield ld

    def setUp(self):
        super().setUp()
        self.job_id = request(self.store, "request", self.base)
        self.worker = Worker(self.store)

    def test_exactly_once_and_capacity(self):
        with self.assertRaises(Refused):
            request(self.store, "request", "0" * 40)
        self.assertEqual(1, self.store.db.execute("select count(*) from sessions").fetchone()[0])
        with self.assertRaises(ValueError):
            request(self.store, "x" * 129, self.base)
        with self.fresh("other") as other:
            with self.assertRaises(Refused), own(other, self.job_id, self.worker):
                pass
            with self.assertRaises(ValueError):
                replay(self.root, "other", self.repo, self.job_id)
            blocked = request(other, "request", self.base)
            with own(self.store, self.job_id, self.worker) as first:
                first.start(CAPS)
                with self.assertRaises(BlockingIOError), own(self.store, self.job_id, self.worker):
                    pass
                with own(other, blocked, Worker(other)) as owner:
                    for caps in [dict(total=1, codex=2), dict(total=2, codex=1)]:
                        with self.assertRaises(Refused):
                            owner.start(caps)
                        self.assertEqual(other.status(blocked)["state"], "pending")

    def test_racing_identical_requests(self):
        barrier = threading.Barrier(2)

        def admit():
            with self.fresh() as ld:
                barrier.wait(5)
                try:
                    return request(ld, "same", self.base)
                except Refused:
                    return None

        with ThreadPoolExecutor(2) as pool:
            jobs = [pool.submit(admit) for _ in range(2)]
            self.assertEqual(sum(bool(j.result()) for j in jobs), 1)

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

    def test_turn_fence_and_replay(self):
        with own(self.store, self.job_id, self.worker) as owner:
            owner.start(CAPS)
            c = open_thread(owner)
            with self.assertRaises(Refused):
                owner.attach("direct")
            turn(c)
            old = approval(c)
            complete(c)
            turn(c, "two")
            new = approval(c)
            for reply in [answer(old), answer(new, "acceptForSession")]:
                with self.assertRaises(Refused):
                    c.decision(reply)
            self.assertEqual(c.decision(answer(new)), answer(8))
            with self.assertRaises(Refused):
                c.decision(answer(new))
            complete(c)
            c.detach()
            with self.assertRaises(Refused):
                turn(c)
        args = (self.root, "first", self.repo, self.job_id)
        before = replay(*args)
        with self.fresh() as fresh, own(fresh, self.job_id, self.worker) as owner:
            d = open_thread(owner, "direct")
            self.assertEqual(d.thread, c.thread)
            frame = dict(
                id=12, method="thread/read", params=dict(threadId=d.thread, includeTurns=True)
            )
            self.assertEqual(d.request(frame), frame)
            d.response(dict(id=12, result=dict(thread=dict(id=d.thread))))
            for i in range(38):
                turn(d, str(i))
                complete(d)
            d.detach()
        offset = before[-1]["position"]
        page = replay(*args, offset)
        self.assertEqual(len(page), 100)
        self.assertEqual(page[0]["event"], "handoff")
        rows = before + page + replay(*args, page[-1]["position"])
        self.assertEqual([r["position"] for r in rows], list(range(1, len(rows) + 1)))
        self.assertNotIn(PRIVATE, json.dumps(rows))
        output = subprocess.check_output(
            [
                sys.executable,
                "-IB",
                Path(__file__).with_name("codex_history.py"),
                *args,
                str(offset),
            ]
        )
        self.assertEqual(json.loads(output), page)
        self.assertNotIn(PRIVATE.encode(), (self.root / "sessions.db").read_bytes())

    def test_lost_attachment_and_reused_response_id(self):
        with own(self.store, self.job_id, self.worker) as owner:
            owner.start(CAPS)
            old = open_thread(owner)
            turn(old)
            complete(old)
        with own(self.store, self.job_id, self.worker) as owner:
            with self.assertRaises(Refused):
                turn(old)
            client = open_thread(owner, "direct")
            with self.assertRaises(Refused):
                client.request(
                    dict(method="thread/read", id=1, params=dict(threadId=client.thread))
                )
            with self.assertRaises(Refused):
                client.request(dict(method="thread/read", id=2, params=dict(threadId="wrong")))
            turn(client)
            token = approval(client)
            self.store.cancel(self.job_id)
            with self.assertRaises(Refused):
                client.decision(answer(token))
            owner.reconcile()

    def test_routing(self):
        with own(self.store, self.job_id, self.worker) as owner:
            owner.start(CAPS)
            c = owner.attach("t3")
            for method in [
                "thread/fork",
                "fs/readFile",
                "command/exec",
                "environment/add",
                "thread/resume",
            ]:
                with self.assertRaises(Refused):
                    c.request(dict(id=1, method=method, params=dict(cwd=CWD, threadId="other")))
            args = dict(cwd=CWD, config={"unsafe": True}, environments=[{"environmentId": "wrong"}])
            msg = c.request(dict(id=1, method="thread/start", params=args))
            self.assertEqual(
                msg["params"], dict(cwd=CWD, environments=[dict(cwd=CWD, environmentId=c.uid)])
            )
            with self.assertRaises(Refused):
                c.response(dict(id=1, result=dict(thread=dict(id="id", environments=[]))))


if __name__ == "__main__":
    unittest.main()
