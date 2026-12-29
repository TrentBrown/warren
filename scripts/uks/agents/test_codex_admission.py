"""Request deduplication and shared capacity."""

import sys
import threading
import unittest
from unittest.mock import patch
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from codex_controller import NeverCreated, own, request
from codex_fixtures import CAPS, Project, Worker
from codex_history import replay
from wire import Refused


class Admission(Project):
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

    def test_cancel_pending(self):
        self.store.cancel(self.job_id)
        self.assertEqual(
            [e["event"] for e in replay(self.root, "first", self.repo, self.job_id)],
            ["requested", "cancelled"],
        )
        manual = self.store.request("codex", self.base, "manual")["id"]
        self.store.cancel(manual)
        self.assertFalse(
            self.store.db.execute("SELECT 1 FROM codex_history WHERE job=?", (manual,)).fetchone()
        )

    def test_lost_finish_reply(self):
        finish = self.store.finish

        def crash(*args):
            finish(*args)
            raise InterruptedError

        with own(self.store, self.job_id, self.worker) as owner:
            self.prepare(owner)
            with patch.object(self.store, "finish", crash), self.assertRaises(InterruptedError):
                owner.deliver(lambda *_: True)
        with self.fresh() as db:
            self.assertEqual(db.result(self.job_id)["base"], self.base)
        events = [e["event"] for e in replay(self.root, "first", self.repo, self.job_id)]
        self.assertEqual(events[-1], "delivered")
        self.assertEqual(events.count("delivered"), 1)

    def test_no_worker(self):
        def refused(job, snapshot):
            raise ConnectionError

        self.worker.provision = refused
        with own(self.store, self.job_id, self.worker) as owner:
            with self.assertRaises(ConnectionError):
                owner.start(CAPS)
            self.worker.remove = lambda job, uid: NeverCreated("another")
            with self.assertRaises(Refused):
                owner.reconcile()
            self.assertTrue(self.store.get(self.job_id)["reserved"])
            self.worker.remove = lambda job, uid: NeverCreated(job)
            owner.reconcile()
            row = self.store.get(self.job_id)
            self.assertFalse(row["reserved"])
            self.assertIsNone(row["uid"])
            self.assertTrue(row["account_pending"])

    def test_existing_worker_needs_generation(self):
        with own(self.store, self.job_id, self.worker) as owner:
            owner.start(CAPS)
            self.worker.remove = lambda job, uid: NeverCreated(job)
            with self.assertRaises(Refused):
                owner.reconcile()
            self.assertTrue(self.store.get(self.job_id)["reserved"])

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


if __name__ == "__main__":
    unittest.main()
