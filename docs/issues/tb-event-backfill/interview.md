# Interview - tb-event-backfill

**Feature start:** 2026-12-06
**Status:** concluded 2026-12-06

Goal run (autonomy `goal`) for TrentBrown/warren#18 and TrentBrown/warren#19,
tracked in TrentBrown/gatereeve#219. It started light. The independent brief
review (codex gpt-6.2-sol, FAIL, F-001) found that rewriting stored
credential data is a security and data-mutation change, ineligible for light
rigor, so the run was raised to full. The human was not asked. Every entry
below was answered by the agent from the grant, gatereeve#219, the two issues
and the code. `brief.md` keeps the earlier light-run record, including the
warren#19 investigation.

Each entry: **Question** / **Answer** / **Answered by:** `human | agent` /
**Decision**. An `agent` entry also records **Options:** and **Reversibility:**.

## Q1. One PR or two?

- **Question:** Ship warren#18 and warren#19 together or separately?
- **Answer:** Together, as two commits in one PR. Both are small and both
  touch `src/db/`. The warren#19 fix (busy timeout before the first pragma)
  also makes the backfill's own open wait out a lock held by the running
  server instead of failing.
- **Answered by:** agent
- **Options:** (a) one PR, two commits; (b) two PRs.
- **Reversibility:** reversible; the commits split cleanly.
- **Decision:** (a). The grant allows either.

## Q2. What surface does the backfill ship as?

- **Question:** A one-off script under `scripts/`, a server-side job, or a CLI
  subcommand?
- **Answer:** `warren db scrub-events`, a subcommand of the existing `db`
  admin group (`warren db migrate-to-postgres` lives there). The installed CLI
  is what runs on Playpen, the group exists for database admin tools, and a
  CLI command gets tests, generated reference docs and the prime golden. It is
  operator-run, never automatic: warren#8's interview Q5 decided the rewrite
  is not a migration, because it is a data mutation that needs its own
  decision, a backup and a rollback plan.
- **Answered by:** agent
- **Options:** (a) script; (b) boot-time job; (c) CLI subcommand.
- **Reversibility:** reversible; the domain function is separate from the
  command.
- **Decision:** (c). (b) would mutate data without an operator decision.

## Q3. Which rows and columns does it rewrite?

- **Question:** Only `events.payload_json`, or also derived data?
- **Answer:** `events.payload_json`, plus `tool_calls.command` and
  `tool_calls.file_paths`. Since warren#8 the rollup is extracted from the
  scrubbed row, so a new tool call stores a scrubbed command. Old rollup rows
  copied the command out of the raw payload (a `curl -H "Authorization:
  Bearer …"` lands there verbatim). Leaving them raw would not match "what
  new events get". `runs` columns and logs stay out of scope, as in warren#8.
- **Answered by:** agent
- **Options:** (a) events only; (b) events and the rollup columns derived
  from them.
- **Reversibility:** reversible; `--table events` limits a pass to events.
- **Decision:** (b).

## Q4. Which scrub, and which env values?

- **Question:** How is "matches what new events get" guaranteed?
- **Answer:** The pass calls the same `scrubPersistedPayload` that
  `EventsRepo.append` calls, with `buildPersistedEnvSecretPattern` over the
  env the command runs in. That is the server's rule when the command runs
  with the server's env exported. Warren does not own where the server's env
  lives (Playpen keeps it in `~/.warren/env`), so the command does not read
  an env file. It names the secret-named variables it sees in its `start`
  line (names only, never values) and warns on stderr when it sees none, so
  a run without the server's env is visible before anything is written.
  `tool_calls` strings go through the same function (a string scrubs as
  `scrubString`).
- **Answered by:** agent
- **Options:** (a) read an env file path flag; (b) the process env, named and
  warned.
- **Reversibility:** reversible; a flag can be added later.
- **Decision:** (b).

## Q5. How is it safe while warren is serving?

- **Question:** How does it avoid long write locks and races with the server?
- **Answer:**
  - Keyset batches by `id` (default 200), bounded by the table's highest id
    read at the start of the pass. Rows appended later went through
    `append`'s scrub (the server must already run warren#8 or later; the
    operator procedure says to deploy first).
  - Each batch reads outside a transaction, scrubs in memory, then writes
    only the changed rows in one short transaction (`runInTransaction`), then
    pauses (default 50 ms) so the server's writers get the database.
  - Events are append-only, so no row read is rewritten by the server
    meanwhile. The only concurrent `tool_calls` write is `recordResult`,
    which sets `is_error` and `result_bytes`, columns the pass does not
    touch.
  - On SQLite (WAL) a reader never blocks the server; a batch's write waits
    at most the 5 s busy timeout for the server's write lock, and the server
    waits at most one batch for the pass. With the warren#19 fix the busy
    timeout also covers the command's open.
  - The database is opened with `skipMigrations: true`: a maintenance
    command must not migrate a live database.
- **Answered by:** agent
- **Options:** (a) one transaction for the whole pass; (b) per-row
  autocommit; (c) per-batch transactions with a pause.
- **Reversibility:** reversible; batch size and pause are flags.
- **Decision:** (c). (a) holds the write lock for the whole pass; (b) costs
  one fsync per row.

## Q6. Idempotence, resume and dry run?

- **Question:** What do "idempotent", "resumable" and "dry run" mean here?
- **Answer:**
  - Idempotent: `scrubPersistedPayload` is idempotent (`[redacted]` matches
    no shape), so a second pass finds no changed row and writes nothing.
  - Resumable: each `batch` line names its `table` and `lastId`;
    `--table <t> --after-id <lastId>` continues after it. Rerunning the
    whole pass also converges, at the cost of rereading. `--after-id` needs a
    single table, because ids are per table.
  - Dry run: reads and scrubs in memory, writes nothing, reports per table
    `scanned`, `changed`, distinct `runs`, `byKind` (event kind counts) and
    the id bounds. Kinds, ids and env variable names are not secrets; no
    payload value is printed.
- **Answered by:** agent
- **Options:** for resume, (a) a checkpoint table; (b) a reported cursor.
- **Reversibility:** reversible.
- **Decision:** (b). A checkpoint table would be a schema change for a
  one-off tool.

## Q7. Backup and rollback?

- **Question:** What is the rollback for a one-way rewrite, given the server
  keeps writing during the pass?
- **Answer:**
  - An interrupted or failed pass needs no rollback. Each batch commits
    atomically, so every row is either still raw or fully scrubbed, and the
    pass is resumed or rerun (Q6).
  - Reverting a completed pass (only if the scrub proves wrong, for example
    over-redaction) is a selective restore, never a whole-database restore.
    The `done` line reports each table's `throughId`. The operator copies
    back, by id, only the columns the pass rewrote (`events.payload_json`,
    `tool_calls.command`, `tool_calls.file_paths`) for ids at or below
    `throughId`, from a backup taken just before the pass. Events are
    append-only and the pass touches no other column, so rows and columns the
    server wrote after the backup are kept. A row deleted since the backup
    (a run deleted with its events) stays deleted.
  - The backup holds the raw credentials. Once the pass is verified, the
    operator deletes it or keeps it as securely as the credentials
    themselves.
  - On Playpen the backup is the existing `VACUUM INTO` snapshot pattern
    under `~/.warren/backups/`. `docs/operations.md` and the PR give the
    selective restore SQL.
- **Answered by:** agent
- **Options:** (a) whole-database restore; (b) selective restore of the
  rewritten columns by id; (c) keep old values in a side table.
- **Reversibility:** n/a (procedure).
- **Decision:** (b). (a) discards the server's concurrent writes (design
  review F-001); (c) keeps the credentials in the live database.

## Q8. warren#19: root cause and fix?

- **Question:** Why does the fixture child die with `database is locked`, and
  what fixes it without retries?
- **Answer:** Two defects in `src/db/client.ts` (evidence in `brief.md`
  findings log):
  1. Bun's `Database.close()` defers the real close while any `prepare()`
     statement is unfinalized, and drizzle prepares one per query. After
     `seedFixtureDb` awaits `db.close()`, the connection stays open with an
     unflushed WAL. Its real close, with the WAL checkpoint and exclusive
     lock, runs at a later GC, possibly while the child opens the file.
  2. `configureSqlitePragmas` sets `busy_timeout` after `journal_mode`, so
     the child's first statement fails at once on that lock instead of
     waiting.

  Fix: `openSqlite` finalizes its tracked statements and closes with
  `close(true)`. If SQLite refuses because a collected statement is not yet
  swept, one synchronous full GC sweeps it and the close is tried once more;
  only then does it fall back to the deferred close, so shutdown never fails
  on it. The busy timeout is set first. Neither is a retry of the boot or a
  longer timeout: the first removes the lock holder, the second applies the
  existing 5 s timeout to the statement that lacked it.
- **Answered by:** agent
- **Options:** (a) fix the seeder only (close via the raw handle); (b) fix
  `openDatabase`'s close and pragma order for every caller; (c) retry the
  boot.
- **Reversibility:** reversible.
- **Decision:** (b). Every file database warren opens has the same close
  behavior, including the backfill's own; (c) is excluded by the grant.

## Q9. How is warren#19 proven?

- **Question:** What counts as proof with repeated runs?
- **Answer:** A harness (kept in the PR description) seeds the fixture
  database, spawns a child that opens it with `openDatabase`, and forces the
  parent's GC 20 to 60 ms later: 20 of 200 runs failed on the old code, 0 of
  200 with the fix. Unit tests in `src/db/client.close.test.ts` fail on the
  old code: the WAL is flushed when `close()` resolves, a statement prepared
  past the tracking still closes, and an open waits out a lock another
  process holds for 400 ms. Then repeated `bootFixture` cycles and repeated
  runs of `scripts/ui-visual/fixture-boot.test.ts`.
- **Answered by:** agent
- **Options:** (a) loop the existing test only; (b) a deterministic race
  harness plus unit tests plus loops.
- **Reversibility:** n/a.
- **Decision:** (b). The flake is rare without forcing the GC (0 of 20 plain
  boot cycles locally), so a loop alone proves little.
