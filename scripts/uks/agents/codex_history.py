"""Private assignment bindings and metadata replay. No provider transcripts."""

import json
import re
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

EVENTS = frozenset(
    """requested reserved ready attached handoff opening opened resumed sending started
    approval accept decline completed interrupted detached checking checked removing
    removed failed cancelled delivered""".split()
)


def opaque(value):
    if type(value) is not str or not re.fullmatch(r"[a-zA-Z0-9_-]{1,128}", value):
        raise ValueError("Invalid opaque identifier")
    return value


def setup(db):
    db.execute("""CREATE TABLE IF NOT EXISTS codex_bindings(
        job TEXT PRIMARY KEY REFERENCES sessions(id), project TEXT, repo TEXT, request TEXT,
        thread TEXT UNIQUE, generation TEXT UNIQUE, client TEXT, attachment TEXT, stage TEXT NOT NULL,
        UNIQUE(project,repo,request))""")
    db.execute("""CREATE TABLE IF NOT EXISTS codex_history(
        job TEXT, position INTEGER, event TEXT, client TEXT, PRIMARY KEY(job,position))""")

    db.execute("""CREATE TABLE IF NOT EXISTS codex_turns(
        job TEXT, turn TEXT, PRIMARY KEY(job,turn))""")
    # Ledger.finish and pending Ledger.cancel commit the terminal event inside
    # the state transition. Uncommitted history is invisible to replay readers.
    db.execute("""CREATE TRIGGER IF NOT EXISTS codex_terminal
        AFTER UPDATE OF state ON sessions
        WHEN NEW.state IN ('complete','failed','cancelled') AND NEW.state<>OLD.state
        AND EXISTS (SELECT 1 FROM codex_bindings WHERE job=NEW.id)
        BEGIN
            UPDATE codex_bindings SET stage='closed',attachment=NULL WHERE job=NEW.id;
            INSERT INTO codex_history SELECT NEW.id,coalesce(max(position),0)+1,
                CASE NEW.state WHEN 'complete' THEN 'delivered' ELSE NEW.state END,NULL
            FROM codex_history WHERE job=NEW.id;
        END""")


def emit(db, job, event, client=None):
    if event not in EVENTS or client not in (None, "t3", "direct"):
        raise ValueError("Unknown event or client")
    db.execute(
        """INSERT INTO codex_history SELECT ?,coalesce(max(position),0)+1,?,?
        FROM codex_history WHERE job=?""",
        (job, event, client, job),
    )


def replay(root, project, repo, job, after=0):
    """Exclusive cursor. Read the committed journal without creating state."""
    if type(after) is not int or not 0 <= after < 2**63:
        raise ValueError("Invalid cursor")
    uri = (Path(root).resolve(strict=True) / "sessions.db").as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True)) as db:
        scope = (job, project, str(Path(repo).resolve(strict=True)))
        if not db.execute(
            "SELECT 1 FROM codex_bindings WHERE job=? AND project=? AND repo=?", scope
        ).fetchone():
            raise ValueError("Unknown assignment")
        db.row_factory = sqlite3.Row
        rows = db.execute(
            """SELECT position,event,client FROM codex_history
            WHERE job=? AND position>? ORDER BY position LIMIT 100""",
            (job, after),
        )
        return [dict(r) for r in rows]


if __name__ == "__main__":
    try:
        root, project, repo, job, cursor = sys.argv[1:]
        print(json.dumps(replay(root, project, repo, job, int(cursor))))
    except (ValueError, OSError, sqlite3.Error):
        sys.exit("Cannot read history. Expected ROOT PROJECT REPO JOB AFTER.")
