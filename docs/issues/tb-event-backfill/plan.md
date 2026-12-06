# Plan - tb-event-backfill

**Feature:** `tb-event-backfill`
**Spec:** [`spec.md`](spec.md)
**Design:** [`design.md`](design.md)
**Interview:** [`interview.md`](interview.md)
**Created:** 2026-12-06

## Inputs

- `spec.md` controls scope, required behavior, and rubric mapping.
- `design.md` supplies the chosen architecture, constraints, and boundaries.
- `interview.md` supplies supporting examples, rationale, references, and edge cases.

## Strategy

Two commits: warren#19 (the SQLite close and open fix and its tests) first,
then warren#18 (the backfill, its command, docs and the planning record).
Focused `bun test` runs while iterating, the race harness and fixture loops
for warren#19, then one `bun run check:all --bail` on the final inputs (the
pre-commit hook), then one PR.

## Steps

- **P1.** `src/db/client.ts`: statement tracking, `close(true)` with one
  forced-collection retry and the deferred fallback; `busy_timeout` first.
  Tests in `src/db/client.close.test.ts`, each shown red on the old code.
  **Advances:** R8, R9.
- **P2.** Race harness (seed, spawn, forced GC), 200 runs on the old and the
  final code; 20 `bootFixture` and `stop` cycles; 10 runs of
  `fixture-boot.test.ts`. **Advances:** R10.
- **P3.** `scrubStoredCredentials` and its tests, including the live-writer
  test on a SQLite file. **Advances:** R1, R2, R3, R4, R5, R6.
- **P4.** `persistedEnvSecretNames`; `warren db scrub-events` and its tests;
  `main.ts` registration; regenerated CLI reference and prime goldens;
  `docs/operations.md` section with the selective restore SQL, and the
  restore test that runs that SQL. **Advances:** R3, R5, R7, R12, R15.
- **P5.** Commit both; the pre-commit `check:all`; open the PR with the
  warren#19 evidence and the Playpen procedure. **Advances:** R10, R11, R12.
- **P6.** Comment on warren#18, warren#19 and gatereeve#219.
  **Advances:** R13.
- **P7.** PR ready for review against `main`; never merge. **Advances:** R14.

## Verification

- Focused tests per step; red runs on the old code for R8 and R9; the race
  harness counts for R10; final `bun run check:all --bail` captured to a log
  with its exit status; hosted CI on the PR head.
- **Final step:** Run full rubric evaluation and produce the completion report.
