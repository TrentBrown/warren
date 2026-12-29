"""Regression tests across ledger, Git publication and authentication boundaries."""

import json
import os
import sqlite3
import struct
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import native
import wire
from session_fixtures import SessionFixture, git

import server
import supervisor as op
import workspace


class Recovery(SessionFixture):
    def test_links_do_not_consume_regular_bytes(self):
        work = workspace.Workspace(self.store.get(self.job()))
        limit = sum(
            len(git(self.repo, "show", self.base + ":" + name).encode())
            for name in ("existing", "gone")
        )
        with patch.object(workspace, "MAX_BYTES", limit):
            files = work.snapshot()
            self.assertEqual(work.publish(files)["commit"], self.base)

    def test_failed_after_hangup(self):
        job = self.job()
        s = self.supervisor(self.store, job)

        def lost(message, word, *args):
            if word == "CLOSED":
                self.assertEqual(self.store.status(job)["state"], "failed")
                raise EOFError
            return True

        with (
            patch.object(op, "confirm", side_effect=lost),
            patch.object(s.cluster, "load", side_effect=InterruptedError),
            self.assertRaises(EOFError),
        ):
            s.start()
        self.assertTrue(s.cluster.removed)
        self.assertFalse(self.store.get(job)["reserved"])
        self.assertTrue(self.store.status(job)["account_pending"])
        with patch.object(op, "confirm", return_value=True):
            self.supervisor(self.store, job).reconcile()
        self.assertFalse(self.store.status(job)["account_pending"])

    def test_ambiguous_auth(self):
        raw = (
            b'{"loggedIn":true,"subscriptionType":"max","apiProvider":"firstParty",'
            b'"authMethod":"console","authMethod":"claude.ai","apiKeySource":null}'
        )
        with self.assertRaises(wire.Refused):
            native.check_route("claude", raw)

    def test_report_budget(self):
        files = {"x": (0o644, b"abc"), wire.REPORT: (0o644, b"text")}
        (self.root / "out").mkdir()
        for name, (_, data) in files.items():
            (self.root / "out" / name).write_bytes(data)
        with patch.object(wire, "MAX_FILES", 1), patch.object(wire, "MAX_BYTES", 3):
            self.assertEqual(wire.decode(wire.collect(self.root / "out")), files)
            with self.assertRaises(wire.Refused):
                wire.encode(files | {"extra": (0o644, b"")})
        with self.assertRaises(wire.Refused):
            wire.encode({wire.REPORT: (0o644, b"a" * 65537)})

    def test_incomplete_path(self):
        with self.assertRaises(wire.Refused):
            wire.decode(struct.pack(">HHI", 8, 0o644, 0) + b"name")

    @patch.object(op, "confirm", return_value=True)
    def test_bad_report_releases_after_closed(self, _):
        job = self.job()
        s = self.supervisor(self.store, job)
        s.cluster.save = lambda: wire.encode({wire.REPORT: (0o644, b"\0")})
        with self.assertRaises(wire.Refused):
            s.start()
        self.assertEqual(self.store.get(job)["reserved"], 0)
        self.assertEqual(self.store.status(job)["state"], "failed")
        self.assertFalse(git(self.repo, "branch", "--list", "warren/*"))

    @patch.object(op, "confirm", return_value=True)
    def test_cancel_during_git_preparation(self, _):
        job, other = self.job(), self.connect()
        self.addCleanup(other.db.close)
        other.db.execute("PRAGMA busy_timeout = 100")
        s = self.supervisor(self.store, job)
        build = s.workspace.tree

        def cancel(files):
            other.cancel(job)
            return build(files)

        s.workspace.tree = cancel
        with self.assertRaises(wire.Refused):
            s.start()
        self.assertFalse(git(self.repo, "branch", "--list", "warren/*"))
        self.assertEqual(self.store.status(job)["state"], "cancelled")

    @patch.object(op, "confirm", return_value=True)
    def test_commit_identity(self, _):
        job = self.job()
        env = {
            "WARREN_BOT_NAME": "Bot Test",
            "WARREN_BOT_EMAIL": "owner@example.invalid",
            "GIT_AUTHOR_NAME": "Wrong",
            "GIT_COMMITTER_NAME": "Wrong",
        }
        with patch.dict(os.environ, env):
            self.supervisor(self.store, job).start()
        branch = self.store.result(job)["branch"]
        self.assertEqual(
            git(self.repo, "log", "-1", "--format=%an %ae %cn %ce", branch),
            "Bot Test owner@example.invalid Bot Test owner@example.invalid",
        )

    def test_rpc_validation(self):
        msg = {
            "method": "tools/call",
            "params": {"name": "warren_agent_status", "arguments": ["job"]},
        }
        self.assertTrue(server.handle(self.store, msg)["isError"])
        msg["params"]["arguments"] = {"job": self.job()}
        with patch.object(self.store, "status", side_effect=sqlite3.OperationalError("private")):
            error = server.handle(self.store, msg)
            self.assertTrue(error["isError"])
            self.assertNotIn("private", json.dumps(error))
        self.assertIn("pending", json.dumps(server.handle(self.store, msg)))


if __name__ == "__main__":
    unittest.main()
