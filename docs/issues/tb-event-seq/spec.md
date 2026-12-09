# Spec - tb-event-seq

**Feature:** `tb-event-seq`
**Created:** 2026-12-08

## Summary

TrentBrown/warren#26 asks for these outcomes:

- Every run event's `seq` is unique and increasing per run, and is assigned
  at insert for both authors (sandbox and Warren), on SQLite and Postgres.
- Existing data is migrated and backfilled.
- The bridge resumes from the sandbox's own position.
- `GET /runs/:id/events?follow=1` and `GET /plan-runs/:id/events?follow=1`
  yield every stored event exactly once, in order.
- `GET /runs/:id/events?since=` is lossless.
- `warren tail`, `warren run` and `warren plan run` use a bare `seq` cursor
  with no 16-event bound, and legacy cursors still resume without loss.

The approved design is `design.md`, with decisions D1–D14 in `interview.md`.

## Definition of Done

The global Definition of Done in the software development workflow applies.
It is `resources/protocol/DEFINITION-OF-DONE.md` in the workflow plugin, and
boundary reviewers receive it with the review packet. Project-specific items:

- `bun run check:all --bail` passes 12/12 on the candidate (AGENTS.md quality
  gates), including `gen:docs:check`, `gen:openapi:check` and the CLI
  reference check inside `lint`.
- `bun run test:pg` passes on the candidate (the Postgres suite, including
  the new Postgres tests).
- The SQLite and Postgres migrations are generated with `bun run db:generate`
  and then extended by hand with the backfill. Both journals are committed.
- No file under `src/ui/` changes.
- No wire vocabulary, OpenAPI or public-projection change.

## Failure model

Handled conditions:

- Any number of concurrent event appends for one run, in any mix of bridge
  (sandbox) and Warren-authored appends, from the Warren server process.
  `EventsRepo` serializes appends per run within the process, so they never
  race each other.
- A rare append from a second process (for example a maintenance script
  against the same database) racing the server. The unique index and up to
  8 insert attempts absorb it. SQLite uses
  one connection. Postgres uses a pool of autocommit statements.
- Broker publishes that arrive out of `seq` order, duplicate publishes, and
  writers that never publish.
- A follow stream whose live phase ends by broker close, by the terminal
  backstop, or by caller abort.
- A bridge that restarts or reconnects mid-run after Warren rows were stored.
- Existing databases with tied `seq` values, late rows, rows with and without
  `origin`, on either dialect.
- `--after` values:
  - a bare `<seq>`;
  - a cursor this version printed;
  - a legacy #22 cursor `<seq>:<parts>[/<floor>]`;
  - a transitional cursor `<seq>~<ids>`.

Outside the model, the feature detects and refuses with a clear error, never
a silent best effort:

- Sustained cross-process contention on one run: an append that loses 8
  allocation races in a row to other processes throws an error that names
  the run. The bridge's existing append-guard handles it.
- A malformed `--after` value is a usage error (exit 2) whose `error`
  record carries `cursor: null`. It never means "from the start".
- A database write that would store a second row with the same
  `(run_id, seq)` is rejected by the unique index on both dialects.

## Acceptance Criteria

- **AC1. Unique per-run order on both dialects.**
  - `EventsRepo.append` assigns `seq` itself. `AppendEventInput` has no
    `seq` field (`sandboxEventSeq` is removed) and has optional `sourceSeq`.
  - Concurrent appends to one run from both authors get distinct,
    consecutive `seq` values (1..n for a new run).
  - A direct insert of a duplicate `(run_id, sandbox_event_seq)` fails,
    because `events_run_seq_idx` is UNIQUE in both dialects.
  - On Postgres, concurrent appends through a two-connection pool store unique
    values, and every append succeeds.
  - An append whose 8 insert attempts all lose throws an error that names
    the run.
- **AC2. Visibility in `seq` order.**
  - A reader pages forward with `listByRun(runId, {sinceSeq: last})`,
    starting at `last = 0` and setting `last` to the highest `seq` each page
    returned, while concurrent writers append to the run.
  - After the writers finish, and one more page is read, the concatenation
    of all pages equals the run's complete `listByRun` result. Every row
    appears exactly once and in order.
  - Tested on both dialects with concurrent writers.
- **AC3. No caller computes `seq`.** No source file outside tests calls
  `maxSeqForRun(...) + 1`, or builds a local seq allocator, to append an
  event. Reap's `createSeqAllocator` is deleted, and every former call site
  appends without a `seq`.
- **AC4. Migration and backfill.** One new migration per dialect does these
  things:
  - adds nullable `events.source_seq`;
  - sets it to the old `seq` for rows with non-null `origin`, and leaves
    NULL elsewhere;
  - renumbers each run in id (insertion) order with
    `new_i = max(old_i, new_{i-1}+1)`, so a tie or a late row moves above
    every row inserted before it;
  - replaces `events_run_seq_idx` with a UNIQUE index of the same name and
    columns.

  Replaying the SQL over an old-schema database that holds ties, a late row
  and rows of two runs gives the expected values exactly. Runs without ties
  or late rows keep every value.
- **AC5. Bridge resumes from the sandbox position.**
  - The bridge stores each sandbox event with `sourceSeq = event.seq`.
  - Its resume cursor is `maxSourceSeqForRun` (`max(source_seq)`), passed to
    `provider.streamEvents({sinceSeq})` and used for its dedupe.
  - `seedResumeUsage` filters by `source_seq`. A usage row whose `seq` is
    above the cursor (because Warren rows advanced `seq`) but whose
    `source_seq` is at or below it is counted.
  - After a Warren row is stored mid-run, a restarted bridge stores every
    sandbox event it had not stored before, and no event it had.
- **AC6. Lossless run follow stream.**
  - `tailRunEvents` with `follow: true` yields every stored row of the run
    exactly once, in increasing `seq`, in each of these cases:
    - out-of-order publishes;
    - duplicate publishes;
    - rows that are never published but are followed by a published row;
    - rows stored after the last publish, when the live phase ends by broker
      close or by the terminal backstop.
  - While the run stays active and no row is published, a stored row reaches
    the follower within one poll interval (the idle poll).
  - A caller abort ends the stream without a drain.
  - History replay pages in bounded chunks (`snapshotLimit`).
- **AC7. Lossless plan-run follow stream.**
  - `tailPlanRunEvents` subscribes to each known child before it reads
    history.
  - With `follow: true`, it yields every child row exactly once, and in
    increasing `seq` per child, under the same conditions as AC6.
  - A child the watcher finds after it has already stored events, or even
    finished, is replayed from the database at discovery, with no later live
    row needed.
  - Each watcher tick reads `seq > last` for every known child.
- **AC8. Lossless `since` read.** `GET /runs/:id/events?since=k&limit=n`
  returns rows with `seq > k` in increasing `seq`, at most `n`, so paging by
  the last returned `seq` visits every row exactly once.
- **AC9. Bare cursor, no bound.**
  - `warren tail --json` `event` records and its terminal record carry
    `cursor` = the decimal `seq` of the last emitted event (or the
    transitional form of AC11 while a legacy cursor's ids remain), else the
    `--after` value normalized, else `null`. The same holds for the
    `event` records of `warren run --json` and `warren plan run --json`.
  - Resuming `warren tail --after <bare cursor>` emits exactly the run's events
    with `seq > cursor`.
  - The bound is gone for every cursor this version prints. A bare cursor
    is never limited by a window. `tail_page_stall` and the 16-seq window
    applied to new cursors no longer exist. The only window left is the
    legacy read of AC11, which applies only to a pre-upgrade cursor passed
    to `--after`.
  - A run with more than 16 events stored late resumes with no loss.
- **AC10. Interleaved-author resume test.**
  - A CLI test stores events from both authors interleaved, with ties that
    the old allocation would have made and with late Warren rows.
  - It runs `warren tail --json --no-follow`, then resumes from every
    emitted cursor.
  - It asserts that the concatenated output for each resume point is
    exactly the stored events after that point, with no loss and no
    duplicates.
  - It runs against a real Warren server (SQLite) through the SDK.
- **AC11. Legacy and transitional cursors.** `--after` accepts a legacy #22
  cursor `<seq>:<parts>[/<floor>]`.
  - It reads `seq > max(floor, seq - 17)` in `seq` order and skips the
    listed event ids.
  - After each emitted event, the cursor is `<seq>~<id>[.<id>…]`, holding
    the listed ids not yet passed. It is a bare `<seq>` once every listed id
    has been passed.
  - `--after <seq>~<ids>` reads `seq > <seq>` and skips those ids.
  - A late row inside the old window that was not emitted before is emitted
    exactly once.
  - Listed ids are never re-emitted, including on a resume from each
    transitional cursor.
  - Malformed values are usage errors (exit 2), as today.
- **AC12. Docs and contract.**
  - The cursor section of `docs/cli-json-output.md` states these points:
    - the bare-seq cursor;
    - no bound;
    - a resume from a cursor this version printed emits each event exactly
      once;
    - legacy cursor handling, with the one-time caveat that a legacy cursor
      from before the upgrade can repeat an event the migration moved up
      into its window (it never skips one).
  - `JSON_CONTRACT` notes no longer mention the window or the 17-event bound.
  - `docs/cli-reference.md` is regenerated.
  - `CHANGELOG.md` `[Unreleased]` names these changes:
    - the `seq` semantics change;
    - the migration and backfill;
    - the bridge cursor;
    - the follow-stream fix;
    - the CLI cursor contract change.
  - Schema and repository comments describe the new meaning of `seq` and
    `source_seq`.

## Rubric

A row that can only be checked after merge (release, deployment or live
acceptance) starts its criterion with `After merge:`. Boundary reviews leave
such rows out.

| # | Criterion | Pass | Fail | Evidence |
|---|-----------|------|------|----------|
| R1 | AC1 unique allocation on both dialects | Repo tests pass on SQLite and under `test:pg`. They cover consecutive `seq` for concurrent mixed-author appends, a rejected duplicate insert, and the error after 8 lost attempts | A duplicate `seq`, a failed append in the concurrent test, or a missing Postgres run | `src/db/repos/events*.test.ts`; the `test:pg` receipt |
| R2 | AC2 visibility in `seq` order | A test on both dialects pages forward by `since = last seen seq` while concurrent writers append, and the concatenated pages equal the final full list | A missing, repeated or misordered row in the concatenation | Repo test; `test:pg` receipt |
| R3 | AC3 no caller allocation | `AppendEventInput` has no seq field. A grep of non-test `src/` for `maxSeqForRun(` shows no `+ 1` append use. `createSeqAllocator` is gone. Typecheck passes | A remaining caller allocation | Diff; typecheck receipt; grep output |
| R4 | AC4 migration and backfill | Migration tests replay both dialects' SQL over old data and assert exact renumbering, `source_seq` by origin, and the unique index | Wrong values, a missing dialect, or a non-unique index | `src/db/migrations/*event-seq*.test.ts`; `test:pg` receipt |
| R5 | AC5 bridge resume | A bridge test shows that a Warren row stored mid-run does not make a restarted bridge skip or duplicate sandbox events, and that `sinceSeq` passed to the provider is the source cursor. A `seedResumeUsage` test counts a usage row whose `seq` exceeds the cursor while its `source_seq` does not | Skip, duplicate, wrong cursor, or a miscounted usage row | `src/runs/stream/*.test.ts` |
| R6 | AC6 run follow stream | Follow tests cover out-of-order, duplicate and unpublished rows, the idle poll while active, broker-close drain, backstop drain, and abort without drain, and each emits every row once in order. A test with more rows than `snapshotLimit` shows every history and gap-fill read requests at most `snapshotLimit` rows | A lost, duplicated or misordered row, or a read larger than `snapshotLimit` | `src/runs/events*.test.ts` |
| R7 | AC7 plan-run follow stream | Plan-run tail tests cover subscribe-before-history, the gap-fill cases (including out-of-order publishes), a late-found child that already finished (replayed at discovery), and an unpublished row picked up by a watcher tick. Each asserts every row once, in increasing `seq` per child | A lost, duplicated or per-child misordered row | `src/plan-runs/tail-events*.test.ts` |
| R8 | AC8 lossless `since` | A test calls `GET /runs/:id/events?since=&limit=` over HTTP, pages through mixed-author rows by the last returned `seq`, and visits every row once in increasing `seq` | Loss or duplicate | Test file and receipt |
| R9 | AC9 bare cursor and no bound | CLI tests show bare cursors on `tail`, `run` and `plan run` records, and a resume with more than 16 late rows. `tail_page_stall` is absent from `src/`, and the 17-seq window is applied only when parsing a legacy (`:`-form) cursor (AC11) | `tail_page_stall` remains, or a window applies to a bare or transitional cursor | `src/cli/*.test.ts`; grep |
| R10 | AC10 interleaved resume | The interleaved two-author test resumes from every emitted cursor with exact expected output | A lost or duplicated event at one or more resume points | The named CLI test and its receipt |
| R11 | AC11 legacy and transitional cursors | Tests cover a legacy cursor with a late row inside the window (emitted once), listed ids (skipped), the transitional cursor after each event (resuming from each emits no listed id and loses nothing), a floor, and malformed values (exit 2) | Loss, duplicate or acceptance of malformed values | `src/cli/tail-cursor*.test.ts` |
| R12 | AC12 docs and contract | The docs, contract notes, regenerated CLI reference, changelog and comments state the new contract. `gen:cli-ref:check`, `gen:docs:check` and `gen:openapi:check` pass | Stale bound text anywhere in `docs/` or `src/cli/`, or a failing generator check | Diff; `check:all` receipt |
| R13 | DoD gates | `bun run check:all --bail` passes 12/12, and `bun run test:pg` passes, on the candidate | Any failing gate | Verification receipts |

## Changes

Append spec amendments here. Do not remove or weaken original criteria.

- 2026-12-08, before implementation authorization: AC4 follows design
  amendment A2 (renumber in id order).

- 2026-12-08, before implementation authorization: the concurrency model now
  follows design amendment A1 (per-run in-process append serialization; the
  index and retry handle other processes). Found by the Postgres race test:
  under sustained contention one writer could lose 8 races in a row.
