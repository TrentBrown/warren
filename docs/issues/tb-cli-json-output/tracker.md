# Branch Tracker - tb-cli-json-output

**Spec:** [`spec.md`](spec.md)
**Plan:** [`plan.md`](plan.md)
**Issues:** [`issues.md`](issues.md)
**Created:** 2026-12-07

## Rubric Status

| # | Criterion (short) | Status | Review | Notes |
|---|-------------------|--------|----|-------|
| R1 | `--json` flag, conflict, formats unchanged | IMPLEMENTED | - | src/cli/output-mode.test.ts, src/cli/json-conformance.test.ts (conflicts), unchanged default/pretty suites |
| R2 | v1 record envelope | IMPLEMENTED | - | src/cli/json-conformance.test.ts, command json tests |
| R3 | per-command records, 1 terminal record | IMPLEMENTED | - | src/cli/json-conformance.test.ts, src/cli/commands/json-results.test.ts, run.json/tail.json/serve.json tests |
| R4 | error records and exit codes | IMPLEMENTED | - | src/cli/output-mode.test.ts (parse error, unexpected throw, exit 4), src/cli/json-contract.test.ts (codes), tail.json (exit 3, 130) |
| R5 | tail records and terminal cursor | IMPLEMENTED | - | src/cli/commands/tail.json.test.ts |
| R6 | resume without gaps or repeats | IMPLEMENTED | - | src/cli/tail-cursor.test.ts, src/cli/commands/tail.json.test.ts |
| R7 | bounded-page reader | IMPLEMENTED | - | src/cli/commands/tail.json.test.ts, tail.test.ts, src/client/client.stream.test.ts |
| R8 | `run`/`plan run` records | IMPLEMENTED | - | src/cli/commands/run.json.test.ts, src/cli/commands/json-results.test.ts |
| R9 | clean stdout for serve/up | IMPLEMENTED | - | src/cli/commands/serve.json.test.ts |
| R10 | contract documented and enforced | IMPLEMENTED | - | docs/cli-reference.md, docs/cli-json-output.md, src/cli/json-contract.test.ts, src/cli/reference.test.ts, prime golden |
| R11 | scope | IMPLEMENTED | - | git diff --name-only (verification check) |
| R12 | full gate | IMPLEMENTED | - | check:all (verification) |

## Review Log

Append pull-request review boundary entries here.
