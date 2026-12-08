# Branch Tracker - tb-coordinator-attention

**Spec:** [`spec.md`](spec.md)
**Plan:** [`plan.md`](plan.md)
**Issues:** [`issues.md`](issues.md)
**Created:** 2026-12-07

## Rubric Status

| # | Criterion (short) | Status | Review | Notes |
|---|-------------------|--------|----|-------|
| R1 | AC1 attention reasons | IMPLEMENTED | feature-final | `src/coordinators/attention.test.ts` (both dialects), handler route tests |
| R2 | AC2 stall rule | IMPLEMENTED | feature-final | `attention.test.ts`, `src/runs/heartbeat.test.ts`, `src/coordinators/stall-threshold.test.ts`; watchdog suite unchanged |
| R3 | AC3 change detection | IMPLEMENTED | feature-final | `attention.test.ts` cursor test; `service.test.ts` field-change tests |
| R4 | AC4 wait --parent | IMPLEMENTED | feature-final | `src/client/coordinator-wait.test.ts`, `src/cli/commands/wait-parent.test.ts` |
| R5 | AC5 CLI contract | IMPLEMENTED | feature-final | `wait-parent.test.ts`, `runs.test.ts`, JSON contract conformance |
| R6 | AC6 docs and capability | IMPLEMENTED | feature-final | regenerated references; instance tests; `docs/design/coordinators.md` section 5 |
| R7 | DoD gates | IN PROGRESS | feature-final | check:all 12/12 at commit; full suite on Postgres 16 locally (scratchpad S6); hosted CI after convergence |
| R8 | AC7 PR state and comment | IN PROGRESS | feature-final | PR evidence check |

## Review Log

Append pull-request review boundary entries here.
