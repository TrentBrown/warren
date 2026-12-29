"""Shared private ledger. Transactions never span provider or cluster calls."""

import json
import os
import re
import secrets
import sqlite3
from contextlib import contextmanager
from pathlib import Path

from wire import require, text

PROVIDERS = ("claude", "codex")
FINAL = ("failed", "cancelled", "complete")


class Ledger:
    def __init__(self, root, project, repo):
        require(re.fullmatch("[a-z][a-z0-9-]{0,62}", project))
        root.mkdir(mode=0o700, parents=True, exist_ok=True)
        require(root.lstat().st_uid == os.getuid() and not root.lstat().st_mode & 0o077)
        self.root = root
        self.project = project
        self.repo = str(Path(repo).resolve(strict=True))
        self.db = sqlite3.connect(root / "sessions.db", isolation_level=None, timeout=15)
        self.db.row_factory = sqlite3.Row
        self.db.execute("""CREATE TABLE IF NOT EXISTS sessions(
            id TEXT PRIMARY KEY, project TEXT, repo TEXT, provider TEXT, base TEXT,
            prompt TEXT, state TEXT, reserved INTEGER DEFAULT 0, stop INTEGER DEFAULT 0,
            profile TEXT, uid TEXT, result TEXT, manifest TEXT, account_pending INTEGER DEFAULT 0)""")

    @contextmanager
    def transaction(self):
        self.db.execute("BEGIN IMMEDIATE")
        try:
            yield
            self.db.commit()
        except BaseException:
            self.db.rollback()
            raise

    def request(self, provider, commit, prompt):
        require(provider in PROVIDERS and re.fullmatch("[a-f0-9]{40}", commit))
        text(prompt, 32768)
        require(prompt.strip())
        job = "agent-" + secrets.token_hex(16)
        self.db.execute(
            "INSERT INTO sessions(id,project,repo,provider,base,prompt,state) VALUES(?,?,?,?,?,?,'pending')",
            (job, self.project, self.repo, provider, commit, prompt),
        )
        return self.status(job)

    def get(self, job):
        require(re.fullmatch("agent-[a-f0-9]{32}", job))
        row = self.db.execute(
            "SELECT * FROM sessions WHERE id=? AND project=? AND repo=?",
            (job, self.project, self.repo),
        ).fetchone()
        require(row, "Unknown session")
        return dict(row)

    def status(self, job):
        row = self.get(job)
        return {
            k: row[k]
            for k in ("id", "project", "provider", "base", "state", "stop", "account_pending")
        }

    def result(self, job):
        row = self.get(job)
        require(row["state"] == "complete", "Result unavailable")
        return json.loads(row["result"])

    def cancel(self, job):
        with self.transaction():
            row = self.get(job)
            require(row["state"] not in (*FINAL, "publishing"), "Session ended or publishing")
            self.db.execute(
                """UPDATE sessions SET stop=1, prompt='',
                state=CASE WHEN state='pending' THEN 'cancelled' ELSE state END WHERE id=?""",
                (job,),
            )
        return self.status(job)

    def reserve(self, job, caps, profile, manifest=None):
        with self.transaction():
            row = self.get(job)
            require(row["state"] == "pending", "Request already claimed or cancelled")
            busy = [r[0] for r in self.db.execute("SELECT provider FROM sessions WHERE reserved=1")]
            provider = row["provider"]
            require(
                len(busy) < caps["total"] and busy.count(provider) < caps[provider],
                "Capacity unavailable. Request remains pending.",
            )
            self.db.execute(
                "UPDATE sessions SET reserved=1,state='starting',profile=?,manifest=? WHERE id=?",
                (profile, json.dumps(manifest), job),
            )

    def phase(self, job, state, uid=None):
        # Only the operator holding the per-session file lock writes phases.
        self.db.execute(
            "UPDATE sessions SET state=?,uid=coalesce(uid,?) WHERE id=? AND reserved=1",
            (state, uid, job),
        )

    def release(self, job):
        # Cancellation wins until this transaction commits. Never lock other
        # projects while waiting for Git or an operator.
        with self.transaction():
            row = self.get(job)
            require(row["state"] == "account-check" and row["reserved"] and not row["stop"])
            self.phase(job, "publishing")

    def confirm_account(self, job):
        with self.transaction():
            require(self.get(job)["account_pending"])
            self.db.execute("UPDATE sessions SET account_pending=0 WHERE id=?", (job,))

    def finish(self, job, delivery=None, pending=False):
        with self.transaction():
            row = self.get(job)
            require(row["reserved"] and row["state"] not in FINAL)
            state, result = ("cancelled" if row["stop"] else "failed"), None
            if delivery is not None:
                require(row["state"] == "publishing" and not row["stop"])
                result = json.dumps(delivery)
                state = "complete"
            self.db.execute(
                "UPDATE sessions SET state=?,result=?,reserved=0,prompt='',account_pending=? WHERE id=?",
                (state, result, pending, job),
            )
