# Branch Tracker - tb-warren-token-and-model

**Spec:** [`spec.md`](spec.md)
**Plan:** [`plan.md`](plan.md)
**Issues:** [`issues.md`](issues.md)
**Created:** 2026-12-04

## Rubric Status

| # | Criterion (short) | Status | Review | Notes |
|---|-------------------|--------|----|-------|
| R1 | workspace-init direct clone redaction | IN REVIEW | PR #12 | `workspace-init.redaction.test.ts`; I-1 |
| R2 | repo-cache fallback warning redaction | IN REVIEW | PR #12 | `workspace-init.redaction.test.ts`; I-1 |
| R3 | other FM2 sites redaction | IN REVIEW | PR #12 | per-site `*.redaction.test.ts`, `net-spawn.test.ts`; I-1 |
| R4 | `scrubSecretText` entry point | IN REVIEW | PR #12 | `event-scrub.text.test.ts`; I-1 |
| R5 | claude-code `--model` argv | IN REVIEW | PR #12 | `claude-code.model.test.ts`; I-2 |
| R6 | observed model recorded | IN REVIEW | PR #12 | `observed-model.test.ts`; I-2 |
| R7 | cost is the CLI's own figure | IN REVIEW | PR #12 | `observed-model.test.ts` bridge case; I-2 |
| R8 | CLI pin 2.1.329 with bump note | IN REVIEW | PR #12 | Dockerfiles; npm publish 2026-11-19; I-2 |
| R9 | gates and hosted CI | IN REVIEW | PR #12 | `check:all` 12/12 on each commit; CI pending; I-2 |
| R10 | issue comments | IN REVIEW | PR #12 | gatereeve#219, warren#6, warren#7 commented; I-2 |
| R11 | PR open, ready, base main, unmerged | IN REVIEW | PR #12 | I-2 |

## Review Log

- 2026-12-04: PR #12 opened at `31f7d6a5`; local Verification PASS; dependency-scan PASS; paired boundary review round 1 started.
