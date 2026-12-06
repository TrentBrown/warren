# Branch Tracker - tb-event-backfill

**Spec:** [`spec.md`](spec.md)
**Plan:** [`plan.md`](plan.md)
**Issues:** [`issues.md`](issues.md)
**Created:** 2026-12-06

## Rubric Status

| # | Criterion (short) | Status | Review | Notes |
|---|-------------------|--------|----|-------|
| R1 | matches append | IN PROGRESS | - | `scrub-stored-credentials.test.ts`; I-2 |
| R2 | tool calls | IN PROGRESS | - | `scrub-stored-credentials.test.ts`; I-2 |
| R3 | idempotent | IN PROGRESS | - | domain and CLI tests; I-2 |
| R4 | resume and bound | IN PROGRESS | - | `scrub-stored-credentials.test.ts`; I-2 |
| R5 | dry run prints no value | IN PROGRESS | - | domain and CLI tests; I-2 |
| R6 | short transactions, live writer | IN PROGRESS | - | live-writer test; I-2 |
| R7 | warning and usage errors | IN PROGRESS | - | `db-scrub-events.test.ts`; I-2 |
| R8 | close completes | IN PROGRESS | - | `client.close.test.ts`; red on old code; I-1 |
| R9 | open waits | IN PROGRESS | - | `client.close.test.ts`; red on old pragma order; I-1 |
| R10 | race gone | IN PROGRESS | - | harness 20/200 old, 0/200 fixed; loops pending; I-1 |
| R11 | gates and hosted CI | NOT STARTED | - | I-2 |
| R12 | Playpen procedure | NOT STARTED | - | PR body; I-2 |
| R13 | issue comments | NOT STARTED | - | I-2 |
| R14 | PR open, ready, base main, unmerged | NOT STARTED | - | I-2 |
| R15 | selective restore keeps writes | IN PROGRESS | - | `scrub-stored-credentials.restore.test.ts`; I-2 |

## Pending manual verification

After merge and deploy, with Trent's go-ahead: the Playpen dry run and pass
(PR description).
