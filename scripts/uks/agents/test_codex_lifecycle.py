"""Worker loss, terminal recovery and pinned Git handback with real Git plumbing."""

import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))

from codex_controller import own, request
from codex_fixtures import CAPS, Project, Worker, complete, open_thread, turn
from codex_history import replay
from session_fixtures import git
from wire import REPORT, Refused
from workspace import Workspace


def approve(*_):
    return True


class Lifecycle(Project):
    def setUp(self):
        super().setUp()
        self.key = request(self.store, "first", self.base)
        self.worker = Worker(self.store)

    def events(self):
        return [r["event"] for r in replay(self.root, "first", self.repo, self.key)]

    def controller(self):
        return own(self.store, self.key, self.worker)

    def test_partial_admission(self):
        provision = self.worker.provision

        def lost(job, data):
            provision(job, data)
            raise ConnectionError

        with self.controller() as owner, patch.object(self.worker, "provision", lost):
            with self.assertRaises(ConnectionError):
                owner.start(CAPS)
        with self.controller() as owner:
            with self.assertRaises(Refused):
                owner.start(CAPS)
            with self.assertRaises(Refused):
                owner.attach("direct")
            self.assertTrue(self.store.get(self.key)["reserved"])
            self.assertEqual((self.worker.starts, self.worker.stops), (1, 0))
            owner.reconcile()
            self.assertEqual(self.store.status(self.key)["state"], "failed")
            self.assertTrue(self.store.status(self.key)["account_pending"])

    def test_controller_death_or_interrupted_turn(self):
        for status in ("lost", "interrupted", "failed"):
            job = request(self.store, status, self.base)
            with own(self.store, job, self.worker) as owner:
                owner.start(CAPS)
                conn = open_thread(owner)
                turn(conn)
                if status != "lost":
                    complete(conn, status)
                    with self.assertRaises(Refused):
                        turn(conn)
            with own(self.store, job, self.worker) as owner:
                with self.assertRaises(Refused):
                    owner.attach("direct")
                with self.assertRaises(Refused):
                    owner.deliver(approve)
                owner.reconcile()
                with self.assertRaises(Refused):
                    self.store.result(job)

    def test_replacement(self):
        with self.controller() as owner:
            self.prepare(owner)
            old = self.worker.uid
        self.worker.uid = "replacement"
        with self.controller() as owner:
            with self.assertRaises(Refused):
                owner.attach("direct")
            with self.assertRaises(Refused):
                owner.reconcile()
            self.assertTrue(self.store.get(self.key)["reserved"])
            self.worker.uid = old
            owner.reconcile()
            self.assertFalse(self.store.get(self.key)["reserved"])

    def test_cleanup_not_proven(self):
        with self.controller() as owner:
            self.prepare(owner)
            self.worker.gone = False
            with self.assertRaises(Refused):
                owner.deliver(approve)
        with self.controller() as owner:
            self.assertEqual(self.worker.stops, 1)
            self.assertTrue(self.store.get(self.key)["reserved"])
            self.worker.gone = True
            owner.reconcile()
            self.assertTrue(self.store.get(self.key)["account_pending"])
            self.assertNotIn("delivered", self.events())

    def test_cancel_at_last_fence(self):
        def cancel(stage, job, proof):
            if stage == "RELEASE":
                self.store.cancel(job)
            return True

        with self.controller() as owner:
            self.prepare(owner)
            with self.assertRaises(Refused):
                owner.deliver(cancel)
            self.assertEqual(self.store.status(self.key)["state"], "cancelled")
            self.assertFalse(git(self.repo, "branch", "--list", "warren/*"))

    def test_owner_check_or_release_declined(self):
        for no in ["CLOSED", "RELEASE"]:
            job = request(self.store, no, self.base)
            with own(self.store, job, self.worker) as owner:
                self.prepare(owner)
                with self.assertRaises(Refused):
                    owner.deliver(lambda stage, *_: stage != no)
                self.assertEqual(bool(self.store.get(job)["account_pending"]), no == "CLOSED")
                self.assertEqual(self.store.status(job)["state"], "failed")
                self.assertFalse(git(self.repo, "branch", "--list", "warren/*"))

    def test_tampered_or_failed(self):
        for problem in ["tamper", "exit"]:
            job = request(self.store, problem, self.base)
            worker = Worker(self.store)
            setattr(worker, problem, True if problem == "tamper" else 7)
            with own(self.store, job, worker) as owner:
                self.prepare(owner)
                with self.assertRaises(Refused):
                    owner.deliver(approve)
                owner.reconcile()
                self.assertEqual(worker.stops, 1)
                self.assertFalse(git(self.repo, "branch", "--list", "warren/*"))

    def test_no_adoption_after_crash(self):
        with self.controller() as owner:
            self.prepare(owner)
            with patch.object(self.store, "finish", side_effect=InterruptedError):
                with self.assertRaises(InterruptedError):
                    owner.deliver(approve)
        branch = Workspace(self.store.get(self.key)).branch
        self.assertEqual(git(self.repo, "rev-parse", branch), self.base)
        self.assertNotIn("delivered", self.events())
        with self.controller() as owner:
            owner.reconcile()
            self.assertNotIn("delivered", self.events())
            self.assertEqual(git(self.repo, "rev-parse", branch), self.base)
            self.assertEqual(self.worker.stops, 1)
            with self.assertRaises(Refused):
                self.store.result(self.key)

    def test_pinned_base_and_check(self):
        with self.controller() as owner:
            self.prepare(owner)
            self.assertEqual(self.worker.files["existing"][1], b"base")
            self.assertNotIn("link", self.worker.files)
            self.worker.files.update(existing=(0o644, b"edited"), added=(0o755, b"new"))
            self.worker.files.pop("gone")
            self.worker.files[REPORT] = (0o644, b"report")
            git(self.repo, "commit", "--allow-empty", "-qm", "advance")
            head = git(self.repo, "rev-parse", "HEAD")
            with patch.object(self.store, "finish", wraps=self.store.finish) as done:
                result = owner.deliver(approve)
                done.assert_called_once()
            self.assertEqual(self.events()[-1], "delivered")
            self.assertEqual(self.store.result(self.key), result)
            self.assertEqual(result["check_exit"], 0)
            self.assertEqual(result["untrusted_report"], "report")
            branch = result["branch"]
            self.assertEqual(git(self.repo, "rev-parse", branch + "^"), self.base)
            self.assertEqual(git(self.repo, "rev-parse", branch + "^{tree}"), result["tree"])
            self.assertEqual(
                git(self.repo, "ls-tree", "--name-only", branch), "added\nexisting\nlink"
            )
            self.assertEqual(git(self.repo, "show", branch + ":existing"), "edited")
            self.assertEqual(git(self.repo, "show", branch + ":link"), "existing")
            self.assertTrue(git(self.repo, "ls-tree", branch, "added").startswith("100755"))
            self.assertEqual(git(self.repo, "rev-parse", "HEAD"), head)
            self.assertEqual((self.repo / "existing").read_bytes(), b"unsaved")

    def test_same_tree(self):
        with self.controller() as owner:
            self.prepare(owner)
            git(self.repo, "commit", "--allow-empty", "-qm", "advance")
            self.assertEqual(owner.deliver(approve)["commit"], self.base)


if __name__ == "__main__":
    unittest.main()
