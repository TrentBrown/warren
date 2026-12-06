# Decision Scratchpad - tb-event-backfill

**Branch start:** 2026-12-06

## [1] Forced collection retry in the SQLite close

[x] **Promote**

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Reversible; one function in `src/db/client.ts`

**Blast Radius:** every SQLite `close()` (server shutdown, CLI, tests)

The first version finalized weakly tracked statements and called `close(true)`. The domain test suite then failed once: a statement collected before the close (its weak reference already empty) was not yet finalized by Bun's lazy sweep, so SQLite refused the close with `database is locked`. Now a refused close runs `Bun.gc(true)`, which sweeps and finalizes, and tries `close(true)` once more; a second refusal falls back to the deferred `close(false)`, the old behavior, so shutdown never fails on it.

**Triggered by:** `scrub-stored-credentials.test.ts` failing in `withDb` teardown when run with its siblings

**Alternatives considered:**
Strong references to every statement (unbounded growth in a server); `close(false)` only (keeps the zombie); throwing on refusal (shutdown could fail)

## [2] Refuse a SQLite path with no database behind it

[x] **Promote**

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Reversible; one check in `src/cli/commands/db-scrub-events.ts`

**Blast Radius:** `warren db scrub-events` only

The command resolves the database like `withCliDb`: `WARREN_DB_URL`, else `WARREN_DB_PATH`, else `<WARREN_DATA_DIR>/warren.db` with `/data` as the default data dir. `warren up` defaults its data dir to `~/.warren/data` instead, so on a host like Playpen a run without `WARREN_DATA_DIR` would point at `/data/warren.db`, and SQLite would create an empty file there and report nothing to change. The command now exits 1 with "no database at <path>" before opening, and the Playpen steps set `WARREN_DATA_DIR` explicitly.

**Triggered by:** writing the Playpen procedure for the PR

**Alternatives considered:**
Default to `~/.warren/data` like `warren up` (diverges from `withCliDb` and the container layout); leave it (a silent no-op pass on the wrong file)
