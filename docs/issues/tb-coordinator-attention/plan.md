# Plan - tb-coordinator-attention

**Feature:** `tb-coordinator-attention`
**Spec:** [`spec.md`](spec.md)
**Design:** [`design.md`](design.md)
**Interview:** [`interview.md`](interview.md)
**Created:** 2026-12-07

## Inputs

- `spec.md` controls scope, required behavior, and rubric mapping.
- `design.md` supplies the chosen architecture, constraints, and boundaries.
- `interview.md` supplies supporting examples, rationale, references, and edge cases.

## Strategy

Derive attention at read time inside the existing worker-list path, sharing
the watchdog's heartbeat, then extend the stateless cursor's fingerprint and
build `wait --parent` as a client-side poll over that cursor. Each layer is a
new module beside its #23 counterpart, so shared files only get small,
additive edits (#28 is in flight). One delivery PR, opened before boundary
review round 1.

## Steps

- **P1.** Move the heartbeat into `src/runs/heartbeat.ts` (watchdog imports
  it; `createdAt` fallback for the stall path) and add `isStalled`.
  **Advances:** R2.
- **P2.** Wire vocabulary (`ATTENTION_REASONS`, `attention`,
  `needsAttention`) in `src/core/wire-coordinator.ts`; config schema
  `attention.stallAfterMinutes` in a new `src/warren-config/attention-config.ts`.
  **Advances:** R1, R2.
- **P3.** Repo reads: `EventsRepo.countNotices`, `QuestionsRepo.openIdsByRun`
  (both dialects). **Advances:** R1, R3.
- **P4.** `src/coordinators/attention.ts` (reasons, threshold resolution) and
  the fingerprint extension in `cursor.ts`; `listCoordinatorWorkers` takes the
  new deps; the handler wires them. Service tests on both dialects.
  **Advances:** R1, R2, R3.
- **P5.** SDK `waitForCoordinatorChange` (`src/client/coordinator-wait.ts`).
  **Advances:** R4.
- **P6.** CLI: `wait [run-id] --parent --changed-since --timeout <duration>`
  (`src/cli/commands/wait-parent.ts`), duration parsing for both forms,
  attention column in `runs --parent`, contract table entries.
  **Advances:** R4, R5.
- **P7.** Instance capability, design record section, OpenAPI fragments,
  regenerated HTTP/OpenAPI/CLI references. **Advances:** R6.
- **P8.** Gates (`check:all`, `test:pg`), PR, boundary reviews, issue
  comment, manager report. **Advances:** R7, R8.

## Verification

- Focused tests per step; `bun run check:all --bail` once on the final
  inputs (pre-commit hook), `bun run test:pg` for the Postgres lane, hosted CI
  on the PR head.
- **Final step:** Run full rubric evaluation and produce the completion report.
