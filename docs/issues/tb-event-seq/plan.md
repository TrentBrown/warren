# Plan - tb-event-seq

**Feature:** `tb-event-seq`
**Spec:** [`spec.md`](spec.md)
**Design:** [`design.md`](design.md)
**Interview:** [`interview.md`](interview.md)
**Created:** 2026-12-08

## Inputs

- `spec.md` controls scope, required behavior, and rubric mapping.
- `design.md` supplies the chosen architecture, constraints, and boundaries.
- `interview.md` supplies supporting examples, rationale, references, and edge cases.

## Strategy

Work bottom-up, so each layer is tested before the next one depends on it:

1. storage and allocation;
2. the callers (driven by the type checker once `sandboxEventSeq` leaves
   `AppendEventInput`);
3. the bridge cursor;
4. the two follow streams;
5. the CLI cursor;
6. docs.

Delivery is one FEATURE candidate on `tb-event-seq`, with one PR into `main`.
The PR is opened before boundary review round 1.

Use focused tests while iterating. The full proof is `bun run check:all
--bail` plus `bun run test:pg`, run as Verification checks with arguments that
stay stable across rounds.

## Steps

- **P1. Schema, migration and allocation.**
  - Add `sourceSeq` (`source_seq`) to both schema modules.
  - Make `events_run_seq_idx` unique.
  - Run `bun run db:generate`, then extend both generated migrations with
    the backfill: copy `source_seq` where `origin IS NOT NULL`, renumber in
    id order with the running maximum, and order the statements so the
    unique index is created last.
  - Rewrite `EventsRepo.append`:
    - appends to one run are serialized in-process by a per-run async lock
      (design A1);
    - `seq` comes from an insert-time subquery;
    - retry on unique violation, 8 attempts, then an error that names the
      run;
    - `sourceSeq` input.
  - Add `maxSourceSeqForRun`.
  - Add repository tests (both dialects): concurrent mixed appends, a
    rejected duplicate insert, and visibility order.
  - Add migration replay tests for both dialects.
  - **Advances:** R1, R2, R4.
- **P2. Callers.**
  - Remove `sandboxEventSeq` from `AppendEventInput`.
  - Delete every `maxSeqForRun() + 1` append pattern and reap's
    `createSeqAllocator`.
  - Update the test fixtures that passed seqs.
  - Fix any test that relied on caller-chosen seq values, so it asserts the
    allocated order instead.
  - **Advances:** R3.
- **P3. Bridge.**
  - Store `sourceSeq: event.seq`.
  - Resume from `maxSourceSeqForRun` (the provider cursor and the dedupe).
  - `seedResumeUsage` filters by `sourceSeq`.
  - Add a bridge restart test with a Warren row stored mid-run.
  - **Advances:** R5.
- **P4. Run follow stream.**
  - Add a per-run ordering helper: duplicate below `last`, direct at
    `last+1`, paged database gap-fill above.
  - Add the idle poll (the terminal-backstop cadence).
  - Add the final drain on broker close and on the backstop, but not on
    abort.
  - Add tests for every AC6 case.
  - Add a `since`-paging test for AC8.
  - **Advances:** R6, R8.
- **P5. Plan-run follow stream.**
  - Subscribe before reading history.
  - Run each child's rows through the per-run helper.
  - Replay a new child from the database at discovery.
  - Read `seq > last` for each child on each watcher tick.
  - Add tests for every AC7 case.
  - **Advances:** R7.
- **P6. CLI cursor.**
  - Rewrite `tail-cursor.ts`:
    - bare `<seq>`;
    - the legacy `<seq>:<parts>[/<floor>]` read window with id skips;
    - the transitional `<seq>~<ids>`.
  - Simplify `tail-reader.ts` (no window and no `tail_page_stall`).
  - Make `run` and `plan run` records carry bare cursors.
  - Add unit tests for the cursor.
  - Add the interleaved two-author resume test against a real
    in-process server (SQLite) through the SDK.
  - **Advances:** R9, R10, R11.
- **P7. Docs and contract.**
  - Update `docs/cli-json-output.md` and the `JSON_CONTRACT` notes.
  - Regenerate `docs/cli-reference.md` (`bun run gen:cli-ref`).
  - Update `CHANGELOG.md` `[Unreleased]` and the schema and repository
    comments.
  - Check `docs/operations.md` and the `since` text in the route table.
  - **Advances:** R12.
- **P8. Gates.**
  - Run `bun run check:all --bail` and `bun run test:pg` on the candidate.
  - **Advances:** R13.

## Verification

- Focused tests after each step (`bun test <files>`), plus `bun run lint`
  and `bun run typecheck`.
- Candidate Verification checks:
  - `bun run check:all --bail` (12/12), in the isolated gate env described
    in the project memory;
  - `bun run test:pg`.
- **Final step:** Run the full rubric evaluation and produce the completion
  report.
