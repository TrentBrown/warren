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
- **Outcome:** Trent answered "Continue (Recommended)", relayed by the
  manager thread. `review-rounds continue` (planning:design) and
  `run.continue` are recorded, so the park is cleared. Draft PR #34 was
  opened before boundary review round 1, which is the round the mandate's
  "open the PR before review round 1" refers to. The run still ends at a
  ready, unmerged PR.

## Evidence notes

- Repro on `origin/main` (d1f90b84): a steer that takes `max(seq) + 1` ties
  with the agent's next event, and `GET /runs/:id/events?follow=1` yields 2
  of the 3 stored rows. The test fails there and is kept in the session
  scratchpad. On this branch the equivalent cases pass in
  `src/runs/events-follow.test.ts`.

## S5. Leave two medium spec-wording findings as recorded (2026-12-08)

- **Context:** Spec review round 5 found two medium wording issues:
  - AC2 says "one more page" where paging to a short page is meant;
  - R9 and R12 have Fail columns that list examples rather than every
    negation.

  In band 4-5 neither blocks, so the review qualified, and implementation
  was authorized on that revision.
- **Decision:** Keep the reviewed spec text. Rewording it would change the
  commitments and need a round-6 human hand-back for wording only. The
  implementation meets the stronger reading in both cases: the AC2 test
  drains until a page adds nothing, and every R9/R12 Pass part has
  evidence.
- **Answered by:** agent
- **Alternatives:** amend the spec now (another human round-trip).
- **Reversibility:** A later spec amendment can reword AC2, R9 and R12.

## S6. Mark PR #34 ready and comment on #26 before boundary round 1 (2026-12-08)

- **Context:** The mandate asks for a stable Verification across review
  rounds. Its GitHub evidence check asserts that PR #34 is open, unmerged,
  ready for review, and that #26 links it.
- **Decision:** Mark #34 ready for review and comment on #26 now, before
  boundary round 1, so the check passes unchanged in every round. The
  comment says the PR is in review. A second comment follows when the PR has
  passed its reviews.
- **Answered by:** agent
- **Alternatives:** change the evidence check at the final round (breaks
  the stable-arguments constraint).
- **Reversibility:** The PR can go back to draft; a merge still needs
  Trent's per-PR instruction.

## S7. Give the fixture double-seed test an explicit timeout (2026-12-08)

- **Context:** `seedFixtureDb > writes byte-identical rows on every seed`
  seeds two databases end to end. On this laptop, under coverage and other
  agents' load (load average 10–17), it ran 5.2–8.5 s against bun's 5 s
  default and blocked the gate and the Verification runner repeatedly. It
  is not slower on this branch: 2.2–3.8 s alone, against 4.3–4.6 s on
  `origin/main` measured at the same time.
- **Decision:** Give that one test a 20 s timeout. Also remove the
  unused exports that code-health flagged (`DEFAULT_IDLE_POLL_MS` and
  `DEFAULT_TERMINAL_POLL_MS` are module-private now).
- **Answered by:** agent
- **Alternatives:** keep rerunning until the host is quiet (it was not, for
  hours).
- **Reversibility:** One argument in a test file.

## S8. Verify with hosted CI on the exact head (2026-12-08)

- **Context:** Local Verification of `check:all` and `test:pg` failed only on
  environment: 5 s timeouts in git-heavy tests under other agents' load,
  even with the manager's shared gate lock, and a stale `warren-test-pg`
  container left by a runner timeout. Hosted CI on the pushed head
  (`ci`, `ci-postgres`, `docker-build`, `acceptance-public`, `smoke`,
  `ui-visual`) passed.
- **Decision:** Verification uses `validation: ci` bound to those runs on
  the exact candidate head. The local checks are the GitHub evidence script
  and code-health, with arguments that stay the same in every round. Each
  later round pushes its fix and binds the new head's CI runs.
- **Answered by:** agent
- **Alternatives:** rerun local gates until the host is quiet.
- **Reversibility:** Configuration only.

## S9. Show per-suite CI results in the evidence check (2026-12-08)

- **Context:** Boundary round 1 (Codex) asked for focused receipts for the
  changed suites, and for `check:all` and `test:pg`, beyond the aggregate CI
  status.
- **Decision:** The GitHub evidence check keeps its command and arguments.
  Its script now also prints, and asserts, the pass/fail/skip counts from
  the hosted `ci` (the `check:all` gates, run step by step) and
  `ci-postgres` (the `test:pg` mirror) logs for every changed test file on
  the candidate head. A changed suite that did not run, or that failed,
  fails the check.
- **Answered by:** agent
- **Alternatives:** add new local check commands (changes the check
  arguments between rounds, which the mandate asks to avoid); dispute
  without new evidence.
- **Reversibility:** Script-only.

## S10. Restore the local check:all and test:pg receipts (2026-12-09)

- **Context:**
  - Codex held R13 open through rounds 1–3, asking for receipts of the
    literal commands `bun run check:all --bail` and `bun run test:pg`.
    Claude accepted the hosted mirrors.
  - GateReeve also reports these checks as uncovered prior behavior: the
    Verification prepared before round 1 ran them, and later rounds did not.
  - Most of the local failures were caused by a stale 0-byte
    `warren-salvage-run_x1.bundle.lock` in `$TMPDIR` (found by the
    coordinator-skill thread and removed), not by this change.
- **Decision:** The final Verification runs both commands again, under the
  shared gate lock and with the same identities as the pre-round-1
  Verification. It keeps the hosted CI binding, the evidence check and
  code-health. The check set changes once, from round 3 to round 4, by
  restoring the two originally planned commands; it does not change after
  that.
- **Answered by:** agent
- **Alternatives:**
  - declare replacement coverage for the two commands (Codex had already
    rejected the hosted mirrors as their replacement);
  - leave R13 to adjudication.
- **Reversibility:** Verification configuration only.

## S11. Normalize the --after value in tail records, as AC9 says (2026-12-09)

- **Context:** Boundary round 4 (Codex) raised the low S3 deviation to
  high: AC9 says a `tail` record with nothing emitted carries the `--after`
  value normalized, and S3 echoed it as given.
- **Decision:** Supersede S3. `tail` and the program-level error records
  print the normalized cursor. For example, a legacy `5:9` prints as `0~9`;
  both resume at the same position.
- **Answered by:** agent
- **Alternatives:** amend AC9 (needs a planning round past the hand-back
  limit).
- **Reversibility:** Two lines in `tail.ts` and `program-failure.ts`.
