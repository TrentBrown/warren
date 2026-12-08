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
| R8 | AC8 migrations both dialects | PASS (slice) | slice r2: codex PASS, claude PASS | migrations 0059 / pg 0054 with RLS; drift test; `coordinators.test.ts` file-store reopen; local `test:pg` passes (repo suite on Postgres); hosted `ci-postgres` runs the service and handler suites on Postgres |
| R9 | DoD gates | IN PROGRESS | feature-final | check:all 12/12 locally; hosted CI recorded as a ci Verification on the exact head after review convergence |
| R10 | AC9 PR state and comment | IMPLEMENTED | feature-final | PR #25 open, ready for review, base main, not merged; GitHub evidence check in the feature Verification |
| R11 | AC10 JSON contract | IMPLEMENTED | feature-final | #22 merged (58477edb); JSON_CONTRACT entries; conformance + unit --json tests |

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

### Feature-final round 1 (3f918730), 2026-12-07

- codex FAIL: OpenAPI (201 status, query parameters, request bodies), Postgres worker-list proof, CI check scope, stale tracker. claude FAIL: CI check scope; 2 lows.
- Fixes: `withCoordinatorOperations` in `scripts/openapi-coordinators.ts`; worker list and cursor tests in the Postgres-run repo suite; `ciRequiredChecks` lists every PR check (ci, docker-build, ci-postgres, smoke, acceptance-public, ui-visual); issues and tracker updated.

### Feature-final round 2 (b6976faf), 2026-12-07

- claude PASS (3 lows). codex FAIL: hosted CI not yet recorded (it is recorded after convergence), `design-review` missing from the planned checks, Postgres handler proof.
- Fixes: the service and handler fixtures follow `WARREN_TEST_DIALECT`, so hosted `ci-postgres` (full suite on Postgres) runs them, and 32/32 pass locally under `test:pg`; `design-review` added to `ciRequiredChecks`; PR #25 labelled `no-automerge`; R8 note corrected.
