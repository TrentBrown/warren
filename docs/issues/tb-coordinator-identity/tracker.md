# Branch Tracker - tb-coordinator-identity

**Spec:** [`spec.md`](spec.md)
**Plan:** [`plan.md`](plan.md)
**Issues:** [`issues.md`](issues.md)
**Created:** 2026-12-07

## Rubric Status

| # | Criterion (short) | Status | Review | Notes |
|---|-------------------|--------|----|-------|
| R1 | AC1 coordinator routes | PASS (slice) | slice r2: codex PASS, claude PASS | `src/server/handlers/coordinators.routes.test.ts`, `src/coordinators/service.test.ts` |
| R2 | AC2 dispatch tag | PASS (slice) | slice r2: codex PASS, claude PASS | `coordinators.dispatch.test.ts`, `src/cli/commands/runs.test.ts` (`run --parent`), `src/client/coordinators.test.ts` |
| R3 | AC3 worker list | PASS (slice) | slice r2: codex PASS, claude PASS | `coordinators.routes.test.ts`, `service.test.ts`, `src/db/repos/coordinators.test.ts` |
| R4 | AC4 change cursor | PASS (slice) | slice r2: codex PASS, claude PASS | `service.test.ts` (5 single-field tests, cost-only, foreign, malformed), `coordinators.routes.test.ts` |
| R5 | AC5 inheritance | PASS (slice) | slice r2: codex PASS, claude PASS | `infra-lost-retry.test.ts`, `provider-retry.test.ts`, `coordinators.dispatch.test.ts` (continue/replicate/rescue) |
| R6 | AC6 CLI | PASS (slice) | slice r2: codex PASS, claude PASS | `src/cli/commands/coordinator.test.ts`, `runs.test.ts` |
| R7 | AC7 docs and capability | PASS (slice) | slice r2: codex PASS, claude PASS | regenerated docs; `scripts/openapi-coordinators.test.ts`; instance tests; `docs/design/coordinators.md` |
| R8 | AC8 migrations both dialects | PASS (slice) | slice r2: codex PASS, claude PASS | migrations 0059 / pg 0054 with RLS; drift test; `coordinators.test.ts` file-store reopen; `test:pg` pending |
| R9 | DoD gates | NOT YET | - | Final FEATURE candidate: hosted CI on the exact head; after #22 rebase |
| R10 | AC9 PR state and comment | NOT YET | - | PR #25 open as draft; ready-for-review after the FEATURE candidate |
| R11 | AC10 JSON contract | IMPLEMENTED | - | #22 merged (58477edb); JSON_CONTRACT entries; conformance + unit --json tests |

## Review Log

Append pull-request review boundary entries here.

### Slice boundary (local), 2026-12-07

- Candidate: f70199a6 (base 9a91ba53), criteria R1-R8, SLICE, local delivery.
- Round 1: codex FAIL (F1 null label, F2 null coordinatorId), claude PASS (one low). Fixed in f70199a6.
- Round 2: codex PASS, claude PASS. Verification: check:all 12/12, test:pg, code-health PASS; dependency scan PASS (no manifest change).
- `slice.integrate` recorded the local checkpoint.
- Final FEATURE (R9-R11) waits on #22 merging; the run parks behind PR #25.

### Resume after #22, 2026-12-07

- Trent's answer to the park: "Wait for #22 (Recommended)". #22 merged as 58477edb (PR #24); `run.continue` recorded.
- Rebased onto main; goldens and generated docs regenerated; usage errors now use #22's `usageFailure`; `JSON_CONTRACT` entries and `--json` tests added.
