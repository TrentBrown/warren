# Design - tb-event-seq

**Status:** draft

Source issue: TrentBrown/warren#26. Interview record: `interview.md` (D1–D14,
all answered by the agent under goal autonomy).

## Problem

A run's events come from two authors. Sandbox events keep the sandbox's own
`seq`. About 30 Warren writers (`steer.sent`, stamps, reap, watchdog, plan-run
ticks and others) compute `max(seq) + 1` and then insert. The read and the
insert are separate, with no lock. The results:

1. **`seq` is not unique per run.** A steer usually takes the same `seq` as
   the agent's next event. A Warren row can also be stored after newer rows.
2. **The follow stream drops events.** `followRunEvents` dedupes on a `seq`
   high-water mark, so a tie, or a row published out of order, is dropped
   from `GET /runs/:id/events?follow=1`. That stream backs `warren run`,
   `warren plan run` and the console. The plan-run tail has the same flaw.
   It also subscribes only after reading history.
3. **`since=` readers can miss late rows.** A row stored late with a lower
   `seq` is behind every cursor already past it. `warren tail` works around
   this with a 16-seq id window (#22), and that window is a documented bound.
4. **A reconnecting bridge can skip sandbox events** (found during the
   interview). The bridge resumes from `max(seq)` across both authors. A
   Warren row stored above the sandbox's next `seq` moves that cursor, so
   sandbox events not yet stored are skipped on reconnect.

## Intent

Every run has one ordering of its events. That ordering is unique, gap-free
for new rows, and increasing in commit order, for both authors, on SQLite
and Postgres. Then:

- any `seq > N` read is lossless;
- the follow streams yield each stored event exactly once, in order;
- `warren tail` resumes from a bare `seq` with no window bound.

Coordinators depend on `tail`, `wait --parent` (#27) and steer events (#28).

## Chosen shape

**Storage (D1–D3, D11).**

- `events.sandbox_event_seq` (TypeScript `sandboxEventSeq`, wire `seq`) keeps
  its name but now holds Warren's per-run order.
- A new nullable column, `events.source_seq`, holds the sandbox's own `seq`.
  Only the bridge sets it for new rows.
- `events_run_seq_idx` on `(run_id, sandbox_event_seq)` becomes a UNIQUE
  index, in both dialects.
- One migration per dialect, generated with `bun run db:generate` and
  extended by hand with a backfill step. The backfill:
  1. Adds `source_seq` and copies the old `seq` into it for rows with a
     non-null `origin`.
     - Since PR #861 (2026-08-14), every bridge-stored row carries `origin`
       (`warren` or `agent`), and no internal Warren writer sets it.
     - So only sandbox-authored rows feed the bridge resume cursor, and a
       run that is live across the upgrade resumes from its true sandbox
       position (planning review F1).
     - Pre-August rows (both authors NULL) get NULL `source_seq`. Those runs
       are long terminal.
  2. Renumbers each run in id (insertion) order with a running maximum,
     `new_i = max(old_i, new_{i-1} + 1)`, computed as
     `rn_i + max_{j<=i}(old_j - rn_j)` with nested window functions
     (amendment A2).
     - A tie moves up past the row it tied with.
     - A late row (one stored after a row with a higher `seq`) moves up past
       every row inserted before it. A reader that had already passed it
       therefore receives it after the upgrade.
     - A run with neither keeps every value. No value moves down.
     - Residual (Postgres only): `serial` ids are drawn at insert, not
       commit, so a late row whose insert began before a newer row's but
       committed after it can keep an id below that row. A reader that
       passed it before the upgrade still misses it. The window is a single
       autocommit statement.
  3. Drops the plain index and creates the unique one.
- **Cutover (amendment A4).** Warren applies migrations at boot, in
  `openDatabase`, inside the drizzle migrator's transaction, before the new
  server accepts a request or starts a bridge.
  - Supported deployments run one Warren process and replace it rather than
    overlap it:
    - K8s: `deploy/k8s/base/deployment.yaml` is a single replica with
      `strategy: Recreate`;
    - compose and local: a single container or process is restarted.
  - So no old-version writer runs during the backfill and index switch, and
    the first event the new server stores already uses the new allocation.
  - If an unsupported second writer did insert during the migration, the
    transaction fails as a whole (in Postgres the unique-index build
    blocks writers until commit, and a collision fails the build), the
    renumbering rolls back with it, and boot fails loudly. Nothing is left
    half-migrated.
  - The changelog tells operators not to run an old-version Warren against
    the database after upgrading.

**Allocation (D2, D12).**

- `EventsRepo.append` assigns `seq` in the INSERT itself:
  `(SELECT coalesce(max(sandbox_event_seq), 0) + 1 FROM events WHERE
  run_id = $run)`.
- Appends to one run are serialized within the Warren process by a per-run
  async lock in `EventsRepo` (amendment A1). The server therefore never
  races itself, and each insert commits before the next one reads `max`.
- Across processes, the INSERT uses `ON CONFLICT DO NOTHING` on
  `events_run_seq_idx`, and an empty result (a lost race) is retried, up to
  8 attempts. After that it throws an error that names the run.
- `AppendEventInput` loses `sandboxEventSeq` and gains optional
  `sourceSeq?: number | null`. Every `maxSeqForRun() + 1` site and reap's
  local allocator go away. The type checker finds them all.
- Why this preserves visibility order:
  - Within the process, the lock orders inserts, and each one autocommits
    before the next starts.
  - SQLite executes one statement at a time, so the statement is atomic.
  - In Postgres, a racing insert computes the same value. It blocks on the
    unique index until the first insert commits, then fails and retries.
  - So in both dialects `seq` N+1 is only stored after N is visible: rows
    become visible in `seq` order.

**Bridge (D4).**

- The bridge's resume cursor becomes `EventsRepo.maxSourceSeqForRun`
  (`max(source_seq)`). It passes that cursor to `provider.streamEvents` and
  dedupes on it.
- `seedResumeUsage` filters on `source_seq`.
- Warren rows no longer move the sandbox cursor.

**Follow streams (D5, D6).**

- `src/runs/events.ts` gets one per-run ordering helper. Given `last`:
  - a row at or below `last` is a duplicate;
  - a row at `last + 1` is yielded directly;
  - a row above `last + 1` triggers a bounded, paged database read of
    `seq > last`, which returns every row up to the published one (by the
    visibility property).
- While waiting, the live phase also reads `seq > last` once per poll
  interval (default 1 s, the terminal-backstop cadence). So a row from a
  writer that never publishes reaches an attached follower within one
  interval, even while the run stays active.
- When the live phase ends because the broker closed or the terminal
  backstop fired, the stream drains the database once. When the caller
  aborted, it does not.
- `tailPlanRunEvents` subscribes to each known child before reading history,
  and sends each child's live rows through the same helper.
- When the watcher finds a new child, it subscribes and then immediately
  reads that child's stored rows from the database (`seq > 0`). So a child
  that starts and finishes between two ticks is still replayed.
- Each watcher tick (2 s) also reads `seq > last` for every known child,
  which is the plan-run idle poll.
- **How the plan-run follow ends.** It ends only when the caller aborts,
  as it does today. It has no terminal end of its own, so no child can be
  left undiscovered by an early server-side stop; the next tick finds it.
  A caller abort ends without a drain, like the run follow. Any future
  server-side end (for example on plan-run terminal state) must first run
  one more discovery and a per-child table read. That is recorded as a
  follow-up, together with the pre-existing gap that `warren plan run`
  waits for the stream to complete.

**HTTP (D7).** `GET /runs/:id/events?since=` is unchanged in shape and now
lossless. No `afterId`.

**CLI (D8, D9).**

- `warren tail`'s cursor becomes the bare `"<seq>"` of the last emitted
  event. Resuming reads `seq > cursor`.
- The window, the id list, `CURSOR_WINDOW` and `tail_page_stall` are
  removed. `warren run` and `warren plan run` event records carry the same
  bare cursor.
- Legacy `"<seq>:<parts>[/<floor>]"` cursors (#22) still parse:
  - **Read:** `seq > max(floor, seq - 17)`, in `seq` order, skipping the
    ids the cursor lists. Event ids are unchanged by the migration, and
    `seq` only moves up, so every row the old window covered is returned.
  - **Cursor after each emitted event:** the transitional form
    `"<seq>~<id>[.<id>…]"`, where `seq` is the emitted event's `seq` and the
    ids are the listed ids not yet passed in this read. Resuming from it
    reads `seq > <seq>` and skips those ids. This avoids planning review
    round 3 F1, where a bare cursor would re-emit a listed event stored
    after a late row.
  - **Back to bare:** once every listed id has been passed, the cursor is
    bare again. All listed rows have `seq` above the window bound, so the
    first full read passes them all.
  - **Accepted one-time repeat:** a row that a pre-upgrade tail emitted
    below its window, and that the migration moved up into the window
    (only possible in a run with ties), is emitted again once. The old ids
    below the window are not in the cursor, and their old `seq` values are
    not kept for Warren-authored rows. Nothing is skipped. Documented as an
    upgrade caveat.
- The JSON record shape is unchanged (`cursor` is still an opaque string).
  The value format and the bound are a contract change, called out for the
  coordinator skill (warren#32).

**Wire (D10).** `source_seq` stays internal. No NDJSON, SDK, OpenAPI or
projection change.

**Docs (D14).**

- `docs/cli-json-output.md` cursor section.
- The JSON contract table notes, if they mention the window.
- `docs/operations.md` `since` wording, if needed.
- `CHANGELOG.md` `[Unreleased]`.
- Schema and repository comments.

## Alternatives considered

- **Id cursor (`?afterId=`) and id dedupe, `seq` left as is.** Rejected. It
  does not make `seq` unique, which the mandate requires. Postgres `serial`
  ids can also commit out of order, so an id cursor can still miss rows.
- **Per-run counter on `runs`, or an advisory lock.** Rejected. Every event
  would take the hot `runs` row lock, or need a transaction around each
  append. The single-statement insert gives the same visibility order with no
  new state.
- **Always read the database on each live broker row.** Rejected: one query
  per event per subscriber. Gap-fill reads only when a gap shows.
- **Reorder broker rows in memory.** Rejected. It cannot see rows that were
  never published.
- **Dense renumber (`row_number`).** Rejected. It would rewrite every run's
  `seq`, because sandbox `seq` has gaps where noise deltas were dropped.
- **Rename `sandbox_event_seq` to `seq`.** Deferred. About 50 files of churn
  for no behavior change.
- **Keep the 16-seq tail window as defense in depth.** Rejected. With a
  lossless `since` it only adds a bound and a failure mode
  (`tail_page_stall`).

## Constraints

- Both dialects. The migration follows AGENTS.md: generated with
  `bun run db:generate` and committed for SQLite and Postgres; `check:rls`
  stays green (no new table); the Postgres suite runs under
  `bun run test:pg`.
- `check:size` (≤500 lines for new files, no growth past frozen ceilings),
  `check:dups`, Biome complexity ≤15 and the other `check:all` gates.
- Wire vocabulary is unchanged. The public projection allowlist is
  unchanged.
- Mandate constraints: branch `tb-event-seq` from origin/main, open the PR
  before review round 1 with stable check arguments, stop at a ready unmerged
  PR, call out the tail/JSON contract change, report to the manager thread,
  comment on #26.
  - "Review round 1" is the first paired boundary review of the code
    candidate (the round whose check arguments must stay stable). Planning
    reviews of `design.md` and `spec.md` are not PR rounds. Draft PR #34 is
    open, so boundary review round 1 will run against an existing PR.
  - The endpoint is unchanged: a ready, unmerged PR. A goal park is the
    protocol's interim stop for a human decision, not the endpoint.

## Open risks

- **Upgrade repeats.** A client holding a pre-upgrade `since=` value, or a
  legacy cursor, on a run with ties or late rows may see a few events again
  after the migration, and receives late rows it had missed. Values only
  move up, and legacy cursors keep their id window. Documented in the
  changelog and the CLI doc.
- **Historical Postgres commit inversions.** See the residual under
  Storage step 2: a pre-upgrade row whose id was drawn before, but whose
  commit landed after, a higher-seq row stays behind a reader that passed
  it. Only rows stored before the upgrade are affected. New rows cannot be,
  because allocation is ordered (A1).
- **Pre-August live runs.** A run whose rows predate `origin` (before
  2026-08-14) and that is somehow still live gets NULL `source_seq`. Its
  bridge would replay from 0 and store duplicates rather than lose events.
  No such run can exist in practice.
- **Postgres retry under contention.** The per-run lock removes in-process
  races. A first version relied on the retry alone, and the Postgres race
  test showed one writer losing 8 races in a row under sustained contention,
  because each loss only proves that some other writer committed. The retry
  now covers only rare cross-process races. An exhausted retry throws, and
  the bridge's append-guard already handles that.
- **Lock scope.** The lock is per process. Warren runs one server process
  (a single replica on K8s), so this covers every production writer.
- **Migration time on large tables.** One window-function pass and one UPDATE
  over `events`. Acceptable for Warren's scale. Noted in the changelog.
- **Idle-poll cost.** One indexed `seq > last` read per follower per second
  (per plan-run follower, one per child every 2 s). This is the same order
  as the existing terminal backstop poll.

## Changes

- **A2 (2026-12-08, after approval, before implementation authorization).**
  The backfill renumbers in id (insertion) order instead of `(seq, id)`
  order, so a historical late row without a tie also moves above the rows
  inserted before it (planning review of A1, F1). Only the ordering key of
  step 2 changes.
- **A3 (2026-12-08, same review cycle).** The plan-run shape states how
  the follow ends (caller abort only, as today) and binds any future
  server-side end to a final discovery and drain (planning review of A2,
  F1).
- **A4 (2026-12-08, design round 8 F1).** States the migration cutover:
  boot-time migration in one transaction, single-process replace-not-overlap
  deployments, and loud whole-transaction failure if a stray writer
  interferes.

- **A1 (2026-12-08, after approval, before implementation authorization).**
  Appends to one run are serialized in-process by a per-run lock. The unique
  index plus `ON CONFLICT DO NOTHING` and the bounded retry remain the
  cross-process backstop. Reason: the Postgres race test starved one writer
  past the 8-attempt bound. The allocation shape (single-statement
  `max + 1`, unique index) and every other decision are unchanged.

- 2026-12-08, before approval: revised for planning review round 1 (F1:
  `source_seq` only for rows with non-null `origin`; F2: legacy cursors keep
  their id window).
- 2026-12-08, before approval: revised for planning review round 2 (F1:
  a newly found plan-run child is replayed from the database at once; F2:
  an idle poll reads `seq > last` each interval, so unpublished rows reach
  live followers).
- 2026-12-08, before approval: revised for planning review round 3 (F1:
  a legacy cursor resumes through a transitional `<seq>~<ids>` cursor
  until its listed ids are passed; F2: the plan-run shape now states the
  discovery replay and the per-tick read that D6 already committed to).
