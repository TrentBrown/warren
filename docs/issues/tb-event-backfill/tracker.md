# Branch Tracker - tb-event-backfill

**Spec:** [`spec.md`](spec.md)
**Plan:** [`plan.md`](plan.md)
**Issues:** [`issues.md`](issues.md)
**Created:** 2026-12-06

## Rubric Status

| # | Criterion (short) | Status | Review | Notes |
|---|-------------------|--------|----|-------|
| R1 | matches append | IN REVIEW | PR #20 | `scrub-stored-credentials.test.ts`; I-2 |
| R2 | tool calls | IN REVIEW | PR #20 | `scrub-stored-credentials.test.ts`; I-2 |
| R3 | idempotent | IN REVIEW | PR #20 | domain, `.sqlite` and CLI tests; I-2 |
| R4 | resume, mid-batch failure, bound | IN REVIEW | PR #20 | `scrub-stored-credentials.test.ts`, `.sqlite.test.ts`; I-2 |
| R5 | dry run writes nothing, prints no value | IN REVIEW | PR #20 | domain and CLI tests, 4 secrets each; I-2 |
| R6 | short transactions, live writer, both dialects | IN REVIEW | PR #20 | `.sqlite.test.ts` contention tests; Postgres row-lock test; `test:pg` receipt; I-2 |
| R7 | warning and usage errors | IN REVIEW | PR #20 | `db-scrub-events.test.ts`; I-2 |
| R8 | close completes | IN REVIEW | PR #20 | `client.close.test.ts`; red runs in `evidence/red-runs.sh` receipt; I-1 |
| R9 | open waits | IN REVIEW | PR #20 | `client.close.test.ts`; red run in `evidence/red-runs.sh` receipt; I-1 |
| R10 | race gone | IN REVIEW | PR #20 | `evidence/red-runs.sh` (old, at least 10 of 200) and `evidence/final-runs.sh` (0 of 200, 20 cycles, 10 test runs) receipts; `verification.md`; I-1 |
| R11 | gates and hosted CI | IN REVIEW | PR #20 | `check:all` receipt in Verification; pre-commit `check:all` 12/12 per commit; hosted CI bound in Verification (`validation.kind: ci`); I-2 |
| R12 | procedure | IN REVIEW | PR #20 | PR body (printed and asserted by `evidence/delivery-records.sh`), `verification.md`, `docs/operations.md`; I-2 |
| R13 | issue comments | IN REVIEW | PR #20 | URLs below; bodies printed and asserted by `evidence/delivery-records.sh`; I-2 |
| R14 | PR open, ready, base main, unmerged | IN REVIEW | PR #20 | `gh pr view` printed and asserted by `evidence/delivery-records.sh`; `no-automerge` label set; I-2 |
| R15 | selective restore keeps writes | IN REVIEW | PR #20 | `scrub-stored-credentials.restore.test.ts`; I-2 |

## Delivery records

- PR: https://github.com/TrentBrown/warren/pull/20 (base `main`).
- PR marked ready for review on 2026-12-06 (not merged).
- Comments (R13), posted 2026-12-06; the gatereeve#219 status is edited to name the current head:
  - warren#18: https://github.com/TrentBrown/warren/issues/18#issuecomment-7461488951
  - warren#19: https://github.com/TrentBrown/warren/issues/19#issuecomment-7461489882
  - gatereeve#219 (status): https://github.com/TrentBrown/gatereeve/issues/219#issuecomment-7461491681

## Pending manual verification

After merge and deploy, with Trent's go-ahead: the Playpen dry run and pass
(`verification.md`, PR description).
