# Branch Tracker - tb-coordinator-skill

**Spec:** [`spec.md`](spec.md)
**Plan:** [`plan.md`](plan.md)
**Issues:** [`issues.md`](issues.md)
**Created:** 2026-12-08

## Rubric Status

| # | Criterion (short) | Status | Review | Notes |
|---|-------------------|--------|----|-------|
| R1 | Packaging, generation and agreement | IMPLEMENTED | - | `build-plugins.test.ts`, `check-coordinator-plugin.test.ts`; `gen:plugins:check` in lint |
| R2 | Harness smoke | IMPLEMENTED | - | `smoke-coordinator-plugin.test.ts`; `bun run smoke:coordinator-plugin --require-both` passes (Claude Code 2.1.333, Codex 0.172.0) |
| R3 | Identity and resume | IMPLEMENTED | - | SKILL.md section 2 |
| R4 | Dispatch and helper | IMPLEMENTED | - | SKILL.md section 3; `coordinator-helpers.test.ts` (dispatch.sh) |
| R5 | Waiting per harness | IMPLEMENTED | - | SKILL.md section 4; `coordinator-helpers.test.ts` (wait-workflow.sh) |
| R6 | Attention handling | IMPLEMENTED | - | SKILL.md section 5 |
| R7 | Steering rules | IMPLEMENTED | - | SKILL.md section 6 |
| R8 | Rules, reporting, T3 | IMPLEMENTED | - | SKILL.md sections 5, 7, 8 |
| R9 | Drift check | IMPLEMENTED | - | `check-coordinator-plugin.test.ts` planted defects |
| R10 | Doc | IMPLEMENTED | - | `docs/coordinator-skill.md`, `docs/README.md`, plugin README |
| R11 | Gates | IMPLEMENTED | - | pre-commit `check:all` 12/12 |
| R12 | Preflight | IMPLEMENTED | - | SKILL.md section 1; scratchpad S5 |

## Review Log

Append pull-request review boundary entries here.
