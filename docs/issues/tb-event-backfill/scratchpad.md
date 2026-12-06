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

## [3] A 30 s per-case timeout for the Postgres backfill suite

[ ] **Promote**

**Answered by:** agent

**Confidence:** MEDIUM

**Reversibility:** Reversible; one constant in `scrub-stored-credentials.test.ts`

**Blast Radius:** the Postgres cases of that test file only

GateReeve Verification round 3 failed one Postgres case ("reads each table's ceiling") at bun's 5 s default timeout while the host load average was 12 to 18; the same file then passed 3 of 3 direct runs. Each Postgres case creates and migrates its own schema through `withDb` before it runs (1 to 4 s per case under that load), so the 5 s budget measured the substrate, not the pass. The Postgres cases now get 30 s; SQLite cases keep the default. This is a test-harness budget, not a product timeout, and not part of the warren#19 fix.

**Triggered by:** Verification round 3 receipt for `bun run test:pg src/db/maintenance/`

**Alternatives considered:**
Leave the default (flakes on a loaded host); run that case on SQLite only (loses Postgres coverage of per-table ceilings)
