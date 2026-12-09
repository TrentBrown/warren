# Decision Scratchpad - tb-event-seq

**Feature start:** 2026-12-08

Working record of decisions made during this feature's lifetime. Append entries
across delivery branches and sessions. Triage at each PR boundary; promoted
entries are appended to `decisions.md`.

Each entry records **Answered by:** `human | agent`. Agent entries also record
their alternatives and **Reversibility:**; goal runs publish them on the PR.

## S1. Serialize appends per run inside the process (2026-12-08)

- **Context:** `test:pg` ran 8 concurrent writers through the two-connection
  test pool. One append lost 8 allocation races in a row and threw. A lost
  race only proves that some other writer committed, so the retry bound
  does not hold per writer under sustained contention.
- **Decision:** `EventsRepo` serializes appends per run with a small
  in-process async lock (`withRunAppendLock`). The unique index plus
  `ON CONFLICT DO NOTHING` and the 8-attempt retry stay as the backstop
  across processes. Recorded as design amendment A1.
- **Answered by:** agent
- **Alternatives:** an unbounded retry (one writer can still starve); a
  Postgres advisory lock (needs a transaction around every append); a
  counter column on `runs` (hot row lock).
- **Reversibility:** Private to `EventsRepo.append`; no caller sees it.

## S2. Renumber history in id order (2026-12-08)

- **Context:** The design review of A1 showed that a historical Warren row
  stored late without a tie keeps a `seq` that a reader had already
  passed, when renumbering runs in `(seq, id)` order.
- **Decision:** The backfill renumbers each run in id (insertion) order
  with a running maximum (amendment A2). A late row moves above the rows
  inserted before it, so a reader that missed it receives it after the
  upgrade. Postgres keeps one residual: `serial` ids are drawn at insert,
  not at commit, which the design records.
- **Answered by:** agent
- **Alternatives:** `(seq, id)` order (leaves the late row behind
  readers); a dense renumber (rewrites every run's values).
- **Reversibility:** `source_seq` keeps each bridge row's old value; a
  reverse migration can restore order for those rows.

## S3. Echo a valid `--after` value as given in tail records (2026-12-08)

- **Context:** A legacy cursor normalizes to a transitional form (for
  example `"5:9"` to `"0~9"`), which would surprise an operator who passed
  the legacy value back.
- **Decision:** Before `tail` emits anything, its records (and the
  program-level error records) carry the `--after` text exactly as given,
  once it parses. Cursors printed after an emitted event use the new forms.
- **Answered by:** agent
- **Alternatives:** always print the normalized form.
- **Reversibility:** Two lines in `tail.ts` and `program-failure.ts`.

## S4. Design review reached the round-6 hand-back (2026-12-08)

- **Context:** The design was approved at planning round 4. Amendments A1
  to A3 (lock, id-order backfill, plan-run end) needed a fresh design
  review, and rounds 5 and 6 each found one more valid gap, which was
  fixed. The protocol refuses round 7 and autonomous judgment until the
  human records `review-rounds` (continue or split) or an amendment.
- **Decision:** Finish implementation, tests and docs locally, open a
  draft PR that lists the blocker, then park (`goal.park`) and ask Trent.
- **Answered by:** agent
- **Alternatives:** revert `design.md` to the approved text and carry the
  amendments only in the spec (rejected: the design would then misstate
  the chosen shape).
- **Reversibility:** A human `review-rounds continue` (or `amend`) and
  `run.continue` resume the run where it stopped.

## Evidence notes

- Repro on `origin/main` (d1f90b84): a steer that takes `max(seq) + 1` ties
  with the agent's next event, and `GET /runs/:id/events?follow=1` yields 2
  of the 3 stored rows. The test fails there and is kept in the session
  scratchpad. On this branch the equivalent cases pass in
  `src/runs/events-follow.test.ts`.
