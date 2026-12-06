# Plan - tb-event-redaction

**Feature:** `tb-event-redaction`
**Spec:** [`spec.md`](spec.md)
**Design:** [`design.md`](design.md)
**Interview:** [`interview.md`](interview.md)
**Created:** 2026-12-05

## Inputs

- `spec.md` controls scope, required behavior, and rubric mapping.
- `design.md` supplies the chosen architecture, constraints, and boundaries.
- `interview.md` supplies supporting examples, rationale, references, and edge cases.

## Strategy

One commit for the change and its tests, one for the planning record.
Focused `bun test` runs while iterating, then one `bun run check:all --bail`
on the final inputs (the repo's validation discipline), then one PR.

## Steps

- **P1.** `scrubPersistedPayload` and the split key sets in
  `event-scrub.ts`; unit tests in `event-scrub.persisted.test.ts`.
  **Advances:** R2, R3, R6.
- **P2.** `EventsRepo` option and the scrub in `append`; repository tests
  and the production-default subprocess test, shown red on the old
  `events.ts`. **Advances:** R1, R3, R11.
- **P2a.** (Amendment 1) `buildPersistedEnvSecretPattern` skips bare
  origins; `EventsRepo` defaults to it; unit and subprocess tests.
  **Advances:** R12.
- **P3.** `stored-event-classification.test.ts`. **Advances:** R4.
- **P4.** Update the two tests that pinned an unscrubbed operator stream;
  add the raw-row projection test; projection doc comment; CHANGELOG.
  **Advances:** R5.
- **P5.** Commit; run `bun run check:all --bail`; open the PR with the
  first-check section. **Advances:** R7, R8.
- **P6.** Comment on warren#8 and gatereeve#219; refresh if the head moves
  before the PR is ready. **Advances:** R9.
- **P7.** PR ready for review against `main`; never merge. **Advances:** R10.

## Verification

- Focused tests per step; final `bun run check:all --bail` captured to a log
  with its exit status; hosted CI on the PR head.
- **Final step:** Run full rubric evaluation and produce the completion report.
