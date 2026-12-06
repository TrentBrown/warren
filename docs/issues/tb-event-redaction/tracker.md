# Branch Tracker - tb-event-redaction

**Spec:** [`spec.md`](spec.md)
**Plan:** [`plan.md`](plan.md)
**Issues:** [`issues.md`](issues.md)
**Created:** 2026-12-05

## Rubric Status

| # | Criterion (short) | Status | Review | Notes |
|---|-------------------|--------|----|-------|
| R1 | credentials never stored | IN REVIEW | PR #17 | `events.test.ts`; red on old `events.ts`; I-1 |
| R2 | every FM1 value type | IN REVIEW | PR #17 | `event-scrub.persisted.test.ts`; I-1 |
| R3 | handles and audit record kept | IN REVIEW | PR #17 | `event-scrub.persisted.test.ts`, `events.test.ts`; I-1 |
| R4 | stored-row classifiers unchanged | IN REVIEW | PR #17 | `stored-event-classification.test.ts`; I-1 |
| R5 | public projection unchanged | IN REVIEW | PR #17 | `runs.events-projection.test.ts`; I-1 |
| R6 | idempotence, neutral payloads | IN REVIEW | PR #17 | `event-scrub.persisted.test.ts`; I-1 |
| R7 | gates and hosted CI | IN REVIEW | PR #17 | `check:all` 12/12 per commit; hosted CI on the head; I-1 |
| R8 | first check in the PR body | IN REVIEW | PR #17 | PR description section; I-1 |
| R9 | issue comments | IN REVIEW | PR #17 | warren#8, gatereeve#219; I-1 |
| R10 | PR open, ready, base main, unmerged | IN REVIEW | PR #17 | I-1 |
| R11 | production env default | IN REVIEW | PR #17 | `events.env-default.test.ts`; red on old `events.ts`; I-1 |
| R12 | bare origins kept (Amendment 1) | IN REVIEW | PR #17 | `event-scrub.persisted.test.ts`, `events.env-default.test.ts`; hosted CI `ci`; I-1 |

## Pending manual verification

None needed for correctness. Operators should know that rows stored before
this change stay raw (interview Q5); a backfill is a follow-up.
