# Decisions - tb-event-backfill

Planning decisions are in `interview.md` (Q1-Q9, all answered by the agent
in a goal run). Implementation decisions promoted from `scratchpad.md`:

---

## Forced collection retry in the SQLite close

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Reversible; one function in `src/db/client.ts`

**Blast Radius:** every SQLite `close()` (server shutdown, CLI, tests)

A statement collected before the close can still wait for Bun's lazy sweep, so SQLite refuses `close(true)`. A refused close runs one `Bun.gc(true)` and tries again, then falls back to the deferred close, so shutdown never fails on it.

**Triggered by:** a test teardown refused by SQLite after weak tracking alone

**Alternatives considered:**
Strong references to every statement; `close(false)` only; throwing on refusal

**Promoted:** 2026-12-06.

---

## Refuse a SQLite path with no database behind it

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Reversible; one check in `src/cli/commands/db-scrub-events.ts`

**Blast Radius:** `warren db scrub-events` only

A run pointed at a path with no database would have created an empty SQLite file and reported nothing to change. The command exits 1 with "no database at <path>" before opening; the Playpen steps set `WARREN_DATA_DIR` explicitly, because `warren up` defaults it to `~/.warren/data` while the CLI defaults to `/data`.

**Triggered by:** writing the Playpen procedure for the PR

**Alternatives considered:**
Default to `~/.warren/data` like `warren up`; leave it

**Promoted:** 2026-12-06.
