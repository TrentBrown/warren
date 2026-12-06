# Spec - tb-event-backfill

**Feature:** `tb-event-backfill`
**Created:** 2026-12-06

## Summary

Fix TrentBrown/warren#18 and TrentBrown/warren#19 (design.md). An operator
command, `warren db scrub-events`, rewrites event and tool-call rows stored
before warren#8 through warren#8's persisted scrub, safely while warren
serves, with a dry run that prints no values. SQLite databases opened by
warren close before `close()` resolves, and an open waits out a briefly held
lock, so the ui-visual fixture boot no longer dies with `database is locked`.

## Definition of Done

The global Definition of Done in the software development workflow applies.
It is `resources/protocol/DEFINITION-OF-DONE.md` in the workflow plugin, and
boundary reviewers receive it with the review packet. Project-specific:

- `bun run check:all` passes on the final head (the repo's 12 gates).
- No migration, wire-type or HTTP-route change. The CLI gains one
  subcommand, `warren db scrub-events`, with its generated reference and
  prime golden updated.
- The backfill is not run against Playpen or another live database.

## Failure model

Handled conditions:
- FM1. A stored `events.payload_json` value, or a stored `tool_calls.command`
  or `tool_calls.file_paths` value, holding a credential in one of the forms
  warren#8's `scrubPersistedPayload` redacts (a known shape including URL
  userinfo, a value under a credential-named key, a secret-named env value
  of at least 12 characters that is not a bare origin), in a row whose id is
  at most that table's ceiling: its highest id, read when the pass reaches
  that table (`events` first, then `tool_calls`), and reported as
  `throughId`.
- FM2. A warren server running warren#8 or later writing to the same
  database during the pass (SQLite in WAL mode or Postgres).
- FM3. A pass stopped at a batch boundary or in the middle of a batch, then
  run again or resumed with `--after-id`.
- FM4. A SQLite file database closed by one process while another process
  opens it, and a lock on the file held by another process for less than the
  5 s busy timeout when warren opens it.
- FM5. Reverting a completed pass after the server has written since the
  backup: the selective restore of the rewritten columns by id, at or below
  each table's reported `throughId`, from the pre-pass backup. The restore
  is 1 transaction over every rewritten row, so it runs with warren stopped
  and warren is started again afterwards; the selectivity is what keeps the
  writes made since the backup.

Outside the model, the command or the open detects and refuses with a clear
error, or the gap is named, never a silent best effort:
- A secret in none of the FM1 forms stays in the row (warren#8's residual
  risk). A pass run without the server's secret env values cannot apply the
  env-value rule: the command names the env variables it uses and warns on
  stderr when there are none.
- Rows appended above the starting id by a server older than warren#8 are
  not rewritten; the operator procedure says to deploy warren#8 first.
- Bad flags (unknown table, `--after-id` with both tables, a non-integer or
  out-of-range count) exit 2 with a message before the database is opened.
- A lock held longer than the busy timeout fails the open or the batch with
  `database is locked`, as before.
- If SQLite still refuses the close after one forced collection, `close()`
  falls back to the deferred close rather than failing shutdown.

## Acceptance Criteria

- **AC1.** After a pass, each FM1 row stored raw equals what
  `EventsRepo.append` stores for the same payload with the same env pattern,
  and rows without a credential, including a `delivery.authorized` record,
  are unchanged (FM1).
- **AC2.** `tool_calls.command` and `tool_calls.file_paths` copied from raw
  payloads are scrubbed the same way; rows without a credential are
  unchanged (FM1).
- **AC3.** A second pass reports 0 changed rows in each of the 2 tables and
  performs 0 database writes (FM3).
- **AC4.** A pass stopped after a batch and resumed with that batch's table
  and `lastId` finishes the remaining rows; a batch that fails partway
  through its transaction leaves 0 of its rows changed and a resumed pass
  finishes them; each table's pass stops at that table's ceiling, read when
  its pass begins, even when rows are appended during the pass (FM1, FM2,
  FM3).
- **AC5.** `--dry-run` performs 0 database writes, and its output lines hold
  only these fields: `start` (`event`, `dryRun`, `dialect`, `tables`,
  `envSecretNames`), `batch` (`event`, `table`, `lastId`, `scanned`,
  `changed`) and `done` (`event`, `ok`, `dryRun`, `tables`, each report with
  `table`, `afterId`, `throughId`, `lastId`, `scanned`, `changed`, `runs`
  and `byKind`). `scanned` counts every row read; `changed` counts rows
  whose scrub differs; `runs` counts distinct runs with at least 1 changed
  row; `byKind` maps each event kind to its number of changed rows (empty
  for `tool_calls`). A dry run reports the same counts a real pass would
  write. No payload value or env value appears (FM1).
- **AC6.** Each batch's changed rows are written in 1 transaction of at most
  1000 rows (`--batch-size` 1 to 1000, default 200), with the configured
  pause (`--pause-ms` 0 to 60000, default 50) between batches and none after
  the last; the command opens the database without running migrations; on
  SQLite, a second connection's writes interleave with the pass without
  errors; when the server holds the write lock (SQLite) or a row lock
  (Postgres) as a batch tries to write, the batch waits for it within the 5 s
  busy timeout or the lock's release, and both writes land; server writes
  made while batches are writing all land; on Postgres, the domain suite
  passes when the gated test substrate is enabled (FM2).
- **AC7.** The command warns on stderr when no secret-named env value is
  set, and rejects bad flags with exit code 2 before opening the database:
  an unknown table, `--after-id` with both tables, and a count that is not a
  decimal integer within its bounds (`--after-id` 0 to 2^53 - 1,
  `--batch-size` 1 to 1000, `--pause-ms` 0 to 60000).
- **AC8.** `close()` on a SQLite file database resolves only after the
  connection is closed, also when a statement prepared outside the tracking
  was never finalized; when it is the last connection to the file, its WAL
  is checkpointed to 0 bytes by then. The one exception is the designed
  fallback: a statement still referenced after 1 forced collection leaves
  the close deferred, as before (FM4).
- **AC9.** `openDatabase` on a SQLite file waits out an exclusive lock
  another process holds for 400 ms instead of failing with `database is
  locked` (FM4).
- **AC10.** The fixture race no longer reproduces: the seed, spawn and forced
  collection harness fails at least 10 of 200 runs on the old code and 0 of
  200 on the final code, and repeated `bootFixture` and `stop` cycles and
  repeated runs of `scripts/ui-visual/fixture-boot.test.ts` pass (FM4).
- **AC11.** The PR description and `docs/operations.md` give the exact
  procedure for after the deploy: backup, export of the server env, dry run,
  pass, verification dry run, and rollback as the selective restore of the
  rewritten columns by id at or below `throughId` (never a whole-database
  restore) run with warren stopped, plus disposal of the backup; the PR marks the Playpen run as
  needing Trent's go-ahead (FM5).
- **AC14.** A selective restore keeps the server's writes made after the
  backup: a test takes a backup, runs a pass while a second connection
  appends, applies the documented restore SQL, and finds the rewritten rows
  back to their backup values, and the rows written after the backup (both
  before the pass, inside the ceiling, and during it) present with their
  values unchanged (FM5).
- **AC12.** After the PR opens, 1 comment each on TrentBrown/warren#18,
  TrentBrown/warren#19 and TrentBrown/gatereeve#219 gives the PR URL (3
  comments); the gatereeve#219 comment is a status: PR state, head, what
  each issue's fix is, and that the Playpen run waits for Trent's go-ahead.
- **AC13.** The delivered PR targets `main` of TrentBrown/warren, is open,
  not a draft, and not merged.

## Rubric

A row that can only be checked after merge (release, deployment or live
acceptance) starts its criterion with `After merge:`. Boundary reviews leave
such rows out.

| # | Criterion | Pass | Fail | Evidence |
|---|-----------|------|------|----------|
| R1 | AC1 matches append | A test inserts 6 raw event payloads (a shaped token, an env-only secret, a credential-named key, URL userinfo, a clean row and a `delivery.authorized` record) into 1 run, appends the same 6 through `EventsRepo.append` with the same pattern into another run, runs the pass, and finds the 2 runs' stored payloads equal, 4 rows changed, and the clean and delivery rows unchanged | Pass condition not met (including a missing test or missing evidence) | `bun test src/db/maintenance/scrub-stored-credentials.test.ts` |
| R2 | AC2 tool calls | A test records 2 tool calls (1 with a bearer token in the command and an env secret in a file path, 1 clean); after the pass the first reads `Bearer [redacted]` and `/tmp/[redacted]/notes.md`, the second is unchanged, and the report shows 1 changed of 2 | Pass condition not met | Same test file |
| R3 | AC3 idempotent | A test runs 2 passes; the second reports `changed: 0` for both tables, and SQLite `total_changes()` on the pass's connection is the same before and after the second pass. The CLI test reruns the command and reports `changed: 0` | Pass condition not met | `scrub-stored-credentials.test.ts`, `db-scrub-events.test.ts` |
| R4 | AC4 resume, mid-batch failure and bound | A test stops a pass after its first batch of 2, resumes with `afterId` = that batch's `lastId`, and covers the remaining 4 rows; a test makes the second update of a 3-row batch fail inside the transaction (a SQLite trigger) and finds the first batch scrubbed, all 3 rows of the failed batch still raw, and a resumed pass scrubbing them; another test appends rows during the pass and the report's `scanned` stays at the 6 rows present at the start, with `lastId` equal to `throughId`; a test records 2 tool calls during the events pass and 1 during the tool_calls pass, and the tool_calls `throughId` covers the first 2 and not the third | Pass condition not met | `scrub-stored-credentials.test.ts` |
| R5 | AC5 dry run writes nothing and prints no value | A domain test and a CLI test run a dry run over rows carrying 4 distinct secrets: the rows are unchanged afterwards, the counts and `byKind` are right, and the serialized output contains none of the 4 secrets; the CLI `start` line lists `WARREN_API_TOKEN` by name; a CLI test finds SQLite `total_changes()` unchanged across the dry run and every output line's keys exactly the AC5 field sets; with 6 raw rows (4 carrying credentials, kinds `stdout`, `tool_use`, `system`, `stderr`) in 1 run and 2 clean rows in a second run, the events report is exactly `scanned: 8, changed: 4, runs: 1, byKind: {stdout: 1, tool_use: 1, system: 1, stderr: 1}` | Pass condition not met | Both test files |
| R6 | AC6 short transactions, live writer, both dialects | The code writes each page's changes in 1 `runInTransaction`; tests refuse `batchSize` 1001 and `pauseMs` 60001; a test asserts the pause runs between batches only (1 pause for 2 resumed batches); the command opens with `skipMigrations: true`; a test on a SQLite file runs the pass from 1 connection while a second connection appends between batches, with no error; a test starts the pass while another process holds a SQLite write transaction for 300 ms, and the pass takes at least 250 ms, changes its 4 rows and the other process's row lands; a test runs the pass over 3000 rows while another process inserts in autocommit for 400 ms, and the pass changes the 3000 rows, the other process exits 0 with no stderr, and every row it wrote is present; with the Postgres substrate, a test holds a `tool_calls` row lock in an open transaction for 300 ms, and the pass waits, scrubs the command and the other transaction's `is_error` update is kept; the domain suite passes on Postgres (`bun run test:pg` on the file, or the hosted `ci-postgres` check on the head) | Pass condition not met | Code, `scrub-stored-credentials.test.ts`, Postgres run output or `ci-postgres` |
| R7 | AC7 warning and usage errors | CLI tests show the stderr warning when no secret-named env value is set, and exit code 2 with a message for an unknown table without opening the database; flag-parser tests accept `--batch-size` 1 and 1000 and `--pause-ms` 0 and 60000, and reject `--after-id` with both tables, `--batch-size` 0 and 1001, `--pause-ms` -1 and 60001, `--after-id` `1e3` and 2^53 | Pass condition not met | `db-scrub-events.test.ts` |
| R8 | AC8 close completes | Tests on a SQLite file, each closing the only connection: after drizzle writes, `close()` resolves with the WAL at 0 bytes and the handle refusing queries; with a statement prepared past the tracking and never finalized, the WAL is also at 0 bytes. The first fails on the old `client.ts`; the second fails without the forced-collection retry | Pass condition not met, or no red run recorded | `bun test src/db/client.close.test.ts`; red runs in the PR |
| R9 | AC9 open waits | A test holds an exclusive lock from a child process for 400 ms and `openDatabase` succeeds; it fails with `database is locked` when `busy_timeout` is set after `journal_mode` | Pass condition not met, or no red run recorded | `client.close.test.ts`; red run in the PR |
| R10 | AC10 race gone | The PR records the harness and its results: at least 10 of 200 failures on the old code and 0 of 200 on the final code; at least 20 consecutive `bootFixture` and `stop` cycles pass; `fixture-boot.test.ts` passes at least 10 consecutive runs on the final code | Pass condition not met | PR description; command output |
| R11 | DoD gates | `bun run check:all` passes on the final head, and every hosted CI check on the PR head has completed successfully | Pass condition not met, including a red, pending or absent CI check | Gate log and CI checks |
| R12 | AC11 procedure | The PR description gives an executable command for each of the 7 Playpen steps (backup, env export, dry run, pass, verification dry run, selective restore, backup disposal); `docs/operations.md` describes the same 7 steps with the dry run, pass and restore SQL as commands; the restore is bounded by `throughId`, is not a whole-database restore, and says to stop warren before it and start it after; the PR says Trent's go-ahead is needed before the Playpen run | Any part of the pass condition missing: a step or its command, the `throughId` bound, the stop and start around the restore, the go-ahead statement, or a whole-database restore offered as the rollback | PR body, `docs/operations.md` |
| R15 | AC14 selective restore keeps writes | A test on a SQLite file: back up with `VACUUM INTO`; append 1 event and record 1 tool call (inside the ceilings, absent from the backup); run a pass while a second connection appends 1 more event; apply the restore SQL read from `docs/operations.md`; the rewritten rows equal their backup values, and the 2 later events and the later tool call are present with their values unchanged | Pass condition not met | `bun test src/db/maintenance/scrub-stored-credentials.restore.test.ts` |
| R13 | AC12 comments | 3 comments exist (warren#18, warren#19, gatereeve#219), each with the PR URL; the gatereeve#219 comment gives the PR state, head, each fix in a sentence, and the pending Playpen go-ahead | At least 1 comment missing, without the URL, or the gatereeve#219 status missing 1 of its 4 parts | Comment URLs |
| R14 | AC13 PR state | `gh pr view` shows base `main`, state OPEN, isDraft false, not merged | Pass condition not met | `gh pr view --json baseRefName,state,isDraft,mergedAt` output |

## Changes

Append spec amendments here. Do not remove or weaken original criteria.
