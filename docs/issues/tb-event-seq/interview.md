# Interview - tb-event-seq

**Feature start:** 2026-12-08
**Status:** concluded

Working design notes for TrentBrown/warren#26: run event `seq` values collide
between sandbox-authored and Warren-authored events, and the follow stream
drops the duplicate. This is a goal run, so the human is not watching. The
agent answered every entry below from the issue text, the mandate, the code
and established practice. Each entry records the options considered and how
the choice can be undone.

Grounding facts observed in the code before the interview:

- `events.sandbox_event_seq` is the wire `seq` (`eventToNdjson` in
  `src/server/handlers/runs/event-projection.ts` maps it). Its index
  `events_run_seq_idx (run_id, sandbox_event_seq)` is not unique, in both
  dialects.
- The bridge (`src/runs/stream/bridge.ts`) stores each sandbox event with the
  sandbox's own `seq`. On start it reads `maxSeqForRun` as its resume cursor
  and passes it to `provider.streamEvents({sinceSeq})`. It skips any event
  with `seq <= resumeSeq`.
- About 30 Warren writers compute `maxSeqForRun + 1` and then insert, with
  no transaction (`steer.ts`, `stamp-event.ts`, `plan-runs/tick.ts`, reap,
  watchdog, cancel, retries, previews, triggers, spawn and others). Reap uses
  one read and then a local counter for all its events.
- So a Warren row usually shares a `seq` with the agent's next event. A
  Warren row can also take a `seq` above the sandbox's next one. After a
  reconnect, the bridge then skips sandbox events that were never stored.
  That is a second loss path the issue did not name.
- `followRunEvents` (`src/runs/events.ts`) dedupes the replay, the live
  phase and the terminal drain with one high-water mark on `seq`. A tie or a
  row published out of order is dropped.
- `tailPlanRunEvents` (`src/plan-runs/tail-events.ts`) subscribes to the
  broker only after it reads history, and dedupes with the same per-run
  high-water mark.
- About 12 Warren writers never publish their row to the broker
  (`stamp-event.ts`, `plan-runs/tick.ts`, spawn, triggers and others). The
  follow stream sees those rows only through a later database read.
- `warren tail` (#22) polls bounded pages, and its cursor is
  `<seq>:<id>[.<id>-<offset>…][/<floor>]` with a 16-seq window
  (`src/cli/tail-cursor.ts`). `warren run` and `warren plan run` put the same
  cursor on `event` records. `docs/cli-json-output.md` documents the 16-event
  bound.
- Events are never appended inside `runInTransaction`. SQLite has a single
  writer connection. Postgres runs autocommit statements from a pool.
- Bun's SQLite is 3.51.0, so window functions and `UPDATE … FROM` are
  available.

## Entries

### D1. What does `seq` mean after the fix?

- **Question:** Should `seq` stay the sandbox's number, or become a
  Warren-assigned order?
- **Answer:** `seq` becomes Warren's per-run order: unique, assigned at
  insert, increasing in commit order for both authors. The sandbox's own
  number moves to a new nullable column, `source_seq`, set only on rows the
  bridge stores.
- **Answered by:** agent
- **Options:** (a) keep sandbox `seq` and add an id cursor (`?afterId=`);
  (b) Warren assigns `seq` and keeps the sandbox number apart; (c) give
  Warren rows a fractional or offset `seq` space.
- **Reversibility:** One migration. The old values stay in `source_seq`, so
  a later change could restore them. (a) cannot meet the mandate's "unique
  and monotonic `seq`". Also, Postgres `serial` ids can commit out of order,
  so an id cursor can still miss rows. (c) still collides when two Warren
  writers race.
- **Decision:** (b).

### D2. How is `seq` allocated atomically, in both dialects?

- **Question:** Per-run counter row, advisory lock, or insert-time `max+1`
  with a unique index?
- **Answer:** `EventsRepo.append` assigns the `seq` itself, in one INSERT
  whose value is `(SELECT coalesce(max(seq), 0) + 1 FROM events WHERE
  run_id = ?)`. A unique index on `(run_id, seq)` makes a race impossible to
  store. On a unique violation the repository retries the insert, up to a
  small bound. Callers no longer pass a `seq`.
- **Answered by:** agent
- **Options:** (a) a counter column on `runs`, updated in a transaction with
  the insert; (b) a `pg_advisory_xact_lock` per run; (c) single-statement
  `max+1` plus a unique index and a retry.
- **Reversibility:** Contained in one repository method. Swapping in a
  counter later changes no caller.
- **Why (c):** SQLite runs one statement at a time, so the statement is
  atomic there. In Postgres, a racing insert computes the same value, waits
  on the unique index until the first one commits, then fails and retries.
  So a `seq` of N+1 can only be stored after N is committed: rows become
  visible in `seq` order. That is the property a `since=` reader needs. (a)
  takes the `runs` row lock on every event, and `runs` is updated often.
  (b) needs a transaction around every append.
- **Decision:** (c), bounded retry (8 attempts), with an error that names the
  run if the retries run out.
- **Amendment A1 (after approval):** the Postgres race test showed one
  writer losing 8 races in a row under sustained contention. A lost race
  only proves that some other writer committed, so the bound does not hold
  per writer. `EventsRepo` now serializes appends per run within the
  process with a small async lock, and the index and retry remain the
  backstop across processes. Options were an unbounded retry (starvation is
  still possible), a Postgres advisory lock (needs a transaction per
  append), and the in-process lock. Reversible: the lock is private to the
  repository. Answered by: agent.

### D3. Existing rows: migrate and backfill?

- **Question:** The unique index cannot be created over existing duplicates.
  How are old rows renumbered?
- **Answer:** One migration per dialect. It adds `source_seq`, copies the
  old `sandbox_event_seq` into it for every row, then renumbers each run's
  rows in id (insertion) order with a running maximum (amendment A2; the
  first draft used `(seq, id)` order):
  `new_i = max(old_i, new_{i-1} + 1)`. It then replaces the plain index with
  a unique one.
- **Answered by:** agent
- **Options:** (a) dense renumber (`row_number()`); (b) running-maximum
  renumber; (c) renumber only runs with duplicates.
- **Reversibility:** `source_seq` keeps every old value, so a reverse
  migration could restore it.
- **Why (b):** A run without ties or late rows keeps every value, because
  sandbox `seq` has gaps (noise deltas are dropped) and (a) would close them.
  Only rows at or after a tie or a late row shift, and only upward. Id order
  (A2) matters for a late row with no tie: `(seq, id)` order would leave it
  below the rows a reader had already passed. In id order it moves above
  them, so the reader receives it after the upgrade. A reader's old
  `since=` position can repeat a few events across the upgrade. On
  Postgres, a pre-upgrade row whose id was drawn before a higher-seq row's
  but committed after it stays missed (design, Open risks). (c) is (b)
  restricted, and (b) already leaves those runs unchanged.
- **SQL:** `new_i = rn_i + max_{j<=i}(old_j - rn_j)`, where `rn` is the row
  number in id order. That is a nested window query. SQLite 3.51 and
  Postgres 16 both run it.
- **Which rows get `source_seq` (revised after planning review F1):** only
  rows with `origin IS NOT NULL`. Since PR #861 (2026-08-14), every row the
  bridge stores carries `origin` (`warren` from the local and Docker engine,
  `warren` or `agent` from the K8s log parser), and no internal Warren
  writer sets `origin`. So a non-null `origin` marks a sandbox-authored row,
  and a NULL `origin` on a post-August row marks a Warren-authored one. The
  first draft copied every row, but that would carry a Warren row's old
  value into the bridge resume cursor and skip pending sandbox events on the
  first reconnect after the upgrade. Rows from before August have NULL
  `origin` for both authors and get NULL `source_seq`. Their runs ended long
  ago, so no bridge resumes them.
- **Decision:** (b), with `source_seq` copied from the old `seq` for rows
  with a non-null `origin`.

### D4. What is the bridge's resume cursor?

- **Question:** Does the bridge keep resuming from `max(seq)`?
- **Answer:** No. It resumes from a new `maxSourceSeqForRun`
  (`max(source_seq)`), and it dedupes on the sandbox `seq` against that
  cursor. `seedResumeUsage` filters by `source_seq` too. Warren rows no
  longer move the sandbox cursor, so a reconnect cannot skip sandbox events.
- **Answered by:** agent
- **Options:** keep `max(seq)` (still loses events); a new source cursor.
- **Reversibility:** Local to the bridge.
- **Decision:** New source cursor.

### D5. How does the follow stream become lossless?

- **Question:** With unique `seq`, is high-water dedupe enough?
- **Answer:** Not by itself. Two writers can commit N and N+1 and publish to
  the broker in the opposite order, and many writers never publish. Rule: a
  live row whose `seq` is exactly `last + 1` is yielded directly. A row with
  a larger `seq` triggers a database read of `seq > last` (bounded pages).
  Because rows become visible in `seq` order (D2), that read returns every
  row up to the published one. A row at or below `last` is a duplicate and is
  skipped. When the live phase ends because the broker closed or the
  terminal backstop fired, the stream does one final database drain. When the
  caller aborted, it does not.
- **Idle poll (added after planning review round 2, F2):** while the live
  phase is waiting, the stream also reads `seq > last` from the database
  once per poll interval (default 1 s, the same cadence as the terminal
  backstop). A row stored by a writer that never publishes therefore reaches
  an attached follower within one interval while the run is still active.
- **Answered by:** agent
- **Options:** (a) treat every broker row as a wake-up and always read the
  database; (b) gap-fill only when a gap shows; (c) buffer and reorder broker
  rows in memory; (d) make every writer publish.
- **Reversibility:** Contained in `src/runs/events.ts`.
- **Why (b) plus the idle poll:** (a) costs one query per event per
  subscriber. (c) cannot see rows that were never published. (d) is easy to
  regress, because a new writer can forget to publish, while the poll
  covers every writer. The poll costs one indexed read per follower per
  interval.
- **Decision:** (b), with the shared helper used by the plan-run tail too.

### D6. Does the plan-run follow stream get the same fix?

- **Question:** Is `GET /plan-runs/:id/events?follow` in scope?
- **Answer:** Yes. The issue names `warren plan run` as affected, and the
  mandate asks for a lossless follow stream. The plan-run tail subscribes to
  each known child before it reads history, and runs each child's rows
  through the same per-run gap-fill as D5. When the watcher finds a new
  child, it subscribes and then immediately reads that child's stored rows
  from the database (`seq > 0`). So a short child that starts and finishes
  between two watcher ticks is still replayed (planning review round 2, F1).
  Each watcher tick (every 2 s) also reads `seq > last` for every known
  child, which is the plan-run form of the D5 idle poll.
- **Answered by:** agent
- **Options:** fix only `/runs/:id/events`; fix both.
- **Reversibility:** Contained in `src/plan-runs/tail-events.ts`.
- **Decision:** Fix both.

### D7. Does `GET /runs/:id/events` need an id filter?

- **Question:** The issue suggests `?afterId=`. Is it needed?
- **Answer:** No. Once `seq` is unique and visible in commit order, `since=`
  is lossless. Adding `afterId` would add an API with a weaker guarantee on
  Postgres.
- **Answered by:** agent
- **Options:** add `afterId`; keep `since` only.
- **Reversibility:** `afterId` can be added later without breaking anything.
- **Decision:** Keep `since` only. History order stays `seq`.

### D8. What happens to the `tail` cursor and its 16-event bound?

- **Question:** Remove the bound, relax it, or keep it?
- **Answer:** Remove it. The cursor becomes the bare `"<seq>"` of the last
  emitted event, and resuming reads `seq > cursor`. The window, the id list
  and the `tail_page_stall` error go away. `warren run` and
  `warren plan run` event records carry the same bare cursor. The field stays
  an opaque string, so the JSON record shape does not change. Only its value
  format does.
- **Answered by:** agent
- **Options:** (a) keep the window as defense; (b) widen the window;
  (c) bare `seq`.
- **Reversibility:** The cursor is documented as opaque, so a richer format
  can come back without breaking readers.
- **Decision:** (c). This is a CLI JSON contract change. It is called out in
  the PR and the report for the coordinator skill (warren#32).

### D9. Do old cursors still parse?

- **Question:** A coordinator may hold a `"42:9001.9002-1"` cursor from
  before the upgrade. What does `--after` do with it?
- **Answer (revised after planning review rounds 1 and 3):** It still
  parses, and the resume stays lossless with no duplicates within the
  resumed reads:
  - Read `seq > max(floor, seq - 17)` and skip the listed ids. Ids do not
    change in the migration, and `seq` only moves up, so every row the old
    window covered is returned.
  - After each emitted event, the cursor is `"<seq>~<id>[.<id>…]"`, holding
    the listed ids not yet passed. Resuming from it reads `seq > <seq>` and
    skips those ids. A bare cursor there would re-emit a listed event (round
    3 F1).
  - Once every listed id has been passed, the cursor is bare again.
  - One accepted upgrade caveat: a row a pre-upgrade tail emitted below its
    window, and that the migration moved up into it (only in a run with
    ties), is emitted once more. Nothing is skipped.
  - Malformed values stay a usage error.
- **Answered by:** agent
- **Options:** reject legacy cursors (forces every coordinator to pick a
  bare seq by hand, risking loss); parse their seq only (round 1 F2: loses a
  late row); window then bare (round 3 F1: repeats a listed event); window
  plus a transitional `~` cursor.
- **Reversibility:** Parser-only. The legacy and transitional branches can
  be deleted once no pre-upgrade cursors remain.
- **Decision:** Window plus the transitional cursor. New cursors are bare
  `seq`.

### D10. Are `source_seq` or the new semantics exposed on the wire?

- **Question:** Should the NDJSON event or the SDK `RunEvent` gain
  `sourceSeq`?
- **Answer:** No. Nothing outside the bridge needs it, and the event
  projection is an allowlist. Keeping it internal avoids changes to the
  OpenAPI document, the wire types and the public projection.
- **Answered by:** agent
- **Options:** expose; keep internal.
- **Reversibility:** It can be exposed later as an additive field.
- **Decision:** Keep internal.

### D11. Rename the `sandboxEventSeq` property?

- **Question:** The TypeScript property and column are still called
  `sandboxEventSeq` / `sandbox_event_seq`, but now hold Warren's order.
  Rename them?
- **Answer:** Keep the column and property names. Update the schema and
  repository comments to state the new meaning. A rename touches about 50
  files and the extensions' docs for no behavior gain, and it would bury the
  fix in churn.
- **Answered by:** agent
- **Options:** rename to `seq`; keep the name and fix the comments.
- **Reversibility:** A pure rename can follow in its own PR.
- **Decision:** Keep the names. Record a follow-up suggestion for the rename.

### D12. How do callers change?

- **Question:** What does a Warren writer pass now?
- **Answer:** `AppendEventInput` drops `sandboxEventSeq` and gains optional
  `sourceSeq` (the bridge sets it). Every `maxSeqForRun() + 1` call site and
  reap's local allocator are deleted. `maxSeqForRun` stays for callers that
  read the current position.
- **Answered by:** agent
- **Options:** keep the field and ignore it; remove it.
- **Reversibility:** Mechanical.
- **Why remove:** If the field were kept, callers would believe they control
  `seq`. Removing it makes the type checker find every site.
- **Decision:** Remove the field.

### D13. What proves it, including Postgres?

- **Question:** What tests close the mandate?
- **Answer:**
  - Repository tests on both dialects: concurrent appends from both authors
    get unique, consecutive `seq` values, `source_seq` is kept, and the
    unique index rejects a duplicate. The Postgres race runs under
    `bun run test:pg`, which starts its own container.
  - Migration tests: replay the new SQL over an old schema that holds ties
    and late rows, then assert the running-maximum renumbering, the
    `source_seq` copy and the unique index.
  - Follow-stream tests: interleave both authors with out-of-order and
    missing publishes, and assert each event once, in `seq` order. Also
    cover a broker-close drain and the plan-run tail.
  - Bridge test: a Warren row written mid-run does not make a reconnect skip
    sandbox events.
  - CLI tests: interleave both authors, then resume `tail` from every
    emitted cursor with no loss or duplicates. Also cover a legacy cursor.
- **Answered by:** agent
- **Reversibility:** n/a.
- **Decision:** As listed.

### D14. Docs and changelog

- **Question:** Which documents change?
- **Answer:**
  - `docs/cli-json-output.md`: the cursor section (bare seq, no bound,
    legacy cursors).
  - `docs/http-api.md` and `docs/operations.md`, if their `since` wording
    promises anything new. `docs/http-api.md` is generated, so it changes
    only through `gen:docs`, and only if the route-table description
    changes.
  - The CLI JSON contract table notes, if they mention the window.
  - `CHANGELOG.md` `[Unreleased]`: the `seq` semantics change, the
    migration and the cursor change.
  - The schema and repository comments.
- **Answered by:** agent
- **Reversibility:** Docs only.
- **Decision:** As listed.
