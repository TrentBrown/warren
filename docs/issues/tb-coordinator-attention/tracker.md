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

### Feature-final round 1 (fdfc7a74), 2026-12-07

- codex FAIL: F1 hosted CI not recorded (it is recorded after convergence; all six PR checks already passed on fdfc7a74). Summary also noted a missing withdrawn-question case (R1) and no program-level misuse checks (R5).
- claude FAIL: F1 the steer wake test was not isolated from a stall change (R3); lows F2 design-review not in the CI plan (no such check runs on this fork's PRs), F3 `--timeout` stopped accepting `1e3`, F4 an outage read as a quiet timeout, F5 issues statuses.
- Fixes: isolated steer/transcript/agent-origin wake test plus a `countNotices` assertion; withdrawn-question case; `src/cli/register-run-commands.test.ts` runs the 6 misuse cases through the program with `--json`; `--timeout` bare numbers use `Number()` again; a wait whose last read failed throws; issues in review on PR #30.

### Feature-final round 2 (ee1c3ecd), 2026-12-07

- claude PASS (all round-1 findings resolved; one low: the design record did not mention the outage exit).
- codex FAIL: F1 hosted CI (still post-convergence); review/F2 no registered-command test of `wait <run-id> --timeout 2m` reaching `waitForRun` as 120000 ms.
- Fixes: `register-run-commands.test.ts` drives `wait run_1 --timeout 2m` through the program and asserts the SDK call; design record section 5 documents the outage exit; the PR evidence check prints the PR's check list (no design-review check runs on this fork).
