# Design - tb-event-backfill

**Status:** draft

## Problem

**warren#18.** warren#8 (PR #17, `9f23be5b`) made `EventsRepo.append` scrub
credentials before storing a row. Rows stored earlier still hold raw
credentials in `events.payload_json`, and the `tool_calls` rollup holds the
command and file paths it copied out of those raw payloads. The authenticated
operator stream and any direct reader, including the planned telemetry
harvest (TrentBrown/gatereeve-telemetry#32), see them as stored.

**warren#19.** `scripts/ui-visual/fixture-boot.test.ts` intermittently times
out because the booted warren child exits at start with `warren: database is
locked`. It also fails on `main` and in hosted CI.

## Intent

- An operator can rewrite pre-warren#8 rows so stored history matches what a
  new event gets, safely while warren serves, with a dry run first
  (interview Q2-Q7).
- Closing a SQLite database closes it before `close()` resolves, unless a
  statement is still held after one forced collection (none is in warren
  today), when it falls back to the old deferred close. Opening one waits out
  a briefly held lock. The fixture boot stops failing (interview Q8, Q9).
- A completed pass can be reverted without losing the server's concurrent
  writes; an interrupted pass is resumed, not reverted (Q7).

## Chosen shape

- `src/db/maintenance/scrub-stored-credentials.ts`:
  `scrubStoredCredentials(db, options)` returns one report per table.
  - Tables: `events` (`payload_json`) then `tool_calls` (`command`,
    `file_paths`). Each value goes through `scrubPersistedPayload` with the
    given env pattern; a row is changed when the JSON of the old and new
    values differ.
  - Per table: read `max(id)` as `throughId`; loop keyset pages of
    `batchSize` rows with `afterId < id <= throughId`; write the changed rows
    of a page in one `runInTransaction`; call `onBatch({table, lastId,
    scanned, changed})`; sleep `pauseMs` before the next page.
  - `dryRun` skips the writes. `afterId` needs exactly one table.
  - Report: `table, afterId, throughId, lastId, scanned, changed, runs,
    byKind`. No values.
- `src/observability/event-scrub.ts`: `persistedEnvSecretNames(env)`, the
  names behind `buildPersistedEnvSecretPattern(env)`, sharing one
  env-entry filter with the pattern builders.
- `src/cli/commands/db-scrub-events.ts` and `src/cli/main.ts`:
  `warren db scrub-events [--dry-run] [--table events|tool_calls|all]
  [--after-id N] [--batch-size N] [--pause-ms N]`. It resolves the database
  like `withCliDb`, opens it with `skipMigrations: true`, warns on stderr
  when no secret-named env value is set, and prints NDJSON: `start` (dry
  run, dialect, tables, env names), one `batch` per page, `done` with the
  reports. Bad flags exit 2 before opening the database.
- `src/db/client.ts` (warren#19):
  - `openSqlite` wraps the connection's `prepare` to track statements in a
    weak set (pruned by a `FinalizationRegistry`). `close()` finalizes the
    live ones and calls `close(true)`; on refusal, `Bun.gc(true)` then
    `close(true)` once more; on a second refusal, `close(false)`.
  - `configureSqlitePragmas` sets `busy_timeout` before `journal_mode` and
    `synchronous`.
- Rollback (Q7): no code. `docs/operations.md` and the PR give the
  selective restore: copy `events.payload_json` and `tool_calls.command` and
  `file_paths` back by id from the pre-pass backup, for ids at or below the
  pass's reported `throughId`. A whole-database restore is never the
  rollback, because it would drop the server's writes since the backup.
- Docs: an operator section in `docs/operations.md`; regenerated
  `docs/cli-reference.md` and prime goldens.

## Alternatives considered

- A migration or boot-time job for the backfill: rejected; a data mutation
  needs an operator decision, a backup and a rollback (warren#8 interview
  Q5).
- One transaction for the whole pass, or per-row autocommit: rejected
  (interview Q5).
- A checkpoint table for resume: rejected; a schema change for a one-off tool
  (Q6).
- For warren#19, retrying the fixture boot or lengthening timeouts: excluded
  by the grant and hides the defect. Fixing only the fixture seeder: leaves
  every other `openDatabase` caller with the deferred close (Q8).
- Strong references to every prepared statement: would grow without bound in
  a long-running server, since drizzle prepares a statement per query.

## Constraints

- The scrub rules are warren#8's; this change does not alter them.
- No migration, wire-type or HTTP-route change. One CLI subcommand is added.
- The backfill is never run against Playpen or another live database in
  this run; the PR carries the steps for after the deploy, behind Trent's
  go-ahead.
- No deploy configuration changes.
- Postgres and SQLite both supported through `DrizzleAdapter`.

## Open risks

- A secret matching no known shape, not under a credential-named key and not
  in the env the command runs in stays in the row (warren#8's residual risk).
  Running without the server's env loses the env-value rule; the command
  names the variables it sees and warns when there are none.
- A server running a version before warren#8 keeps writing raw rows above
  `throughId`; the procedure says to deploy first.
- If a statement is still referenced elsewhere when `close()` runs (none is
  in warren today), the close falls back to the old deferred behavior rather
  than failing shutdown.
- The pre-pass backup holds the raw credentials; the procedure says to
  delete it, or keep it as securely as the credentials, once the pass is
  verified.
- A full GC in the close path costs a few milliseconds when it runs; it runs
  only when SQLite refuses the first close.

## Changes
