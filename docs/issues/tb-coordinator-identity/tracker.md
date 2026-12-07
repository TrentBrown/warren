# Branch Tracker - tb-coordinator-identity

**Spec:** [`spec.md`](spec.md)
**Plan:** [`plan.md`](plan.md)
**Issues:** [`issues.md`](issues.md)
**Created:** 2026-12-07

## Rubric Status

| # | Criterion (short) | Status | Review | Notes |
|---|-------------------|--------|----|-------|
| R1 | AC1 coordinator routes | IMPLEMENTED | - | `src/server/handlers/coordinators.routes.test.ts`, `src/coordinators/service.test.ts` |
| R2 | AC2 dispatch tag | IMPLEMENTED | - | `coordinators.dispatch.test.ts`, `src/cli/commands/runs.test.ts` (`run --parent`), `src/client/coordinators.test.ts` |
| R3 | AC3 worker list | IMPLEMENTED | - | `coordinators.routes.test.ts`, `service.test.ts`, `src/db/repos/coordinators.test.ts` |
| R4 | AC4 change cursor | IMPLEMENTED | - | `service.test.ts` (5 single-field tests, cost-only, foreign, malformed), `coordinators.routes.test.ts` |
| R5 | AC5 inheritance | IMPLEMENTED | - | `infra-lost-retry.test.ts`, `provider-retry.test.ts`, `coordinators.dispatch.test.ts` (continue/replicate/rescue) |
| R6 | AC6 CLI | IMPLEMENTED | - | `src/cli/commands/coordinator.test.ts`, `runs.test.ts` |
| R7 | AC7 docs and capability | IMPLEMENTED | - | regenerated docs; `scripts/openapi-coordinators.test.ts`; instance tests; `docs/design/coordinators.md` |
| R8 | AC8 migrations both dialects | IMPLEMENTED | - | migrations 0059 / pg 0054 with RLS; drift test; `coordinators.test.ts` file-store reopen; `test:pg` pending |
| R9 | DoD gates | NOT YET | - | P9 / I-4 |
| R10 | AC9 PR state and comment | NOT YET | - | P10 / I-4 |
| R11 | AC10 JSON contract | NOT YET | - | P7, P10 / I-3, I-4; needs #22 merged |

## Review Log

Append pull-request review boundary entries here.
