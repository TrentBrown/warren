# Branch Tracker - tb-uks-starter

**Spec:** [spec.md](spec.md)
**Plan:** [plan.md](plan.md)
**Issues:** [issues.md](issues.md)
**Created:** 2026-12-17

## Rubric Status

| # | Criterion (short) | Status | Review | Notes |
|---|---|---|---|---|
| R1 | Pilot kit | Implemented | Pending | P1 / I-1 |
| R2 | Shared module | Implemented | Pending | P2 / I-2 |
| R3 | Preview | Implemented | Pending | P3 / I-3 |
| R4 | Cost model | Implemented | Pending | P4 / I-4 |
| R5 | Operator handoff | Implemented | Pending | P5 / I-5 |

## Review Log

Independent design review passed in round two after clarifying isolation. Planning review passed in round three after making stale-kit handling, file protections, preview failures and credential guidance explicit.

The original pilot failed the new plan assertion. With the change, the standalone rehearsal, 22 general mock tests, one pilot mock and 65 focused Bun tests passed locally. The rendered pilot reports two to three workers. Check the PR for candidate-specific independent reviews and CI. Live eligibility, billing, storage headroom and deployment are outside these results.

Both first-round reviewers required the separate hosted UKS preview job in the automated CI plan. The revised plan requires preview as well as ci and docker-build. Added negative tests for the pilot mock input and case-sensitive, well-formed Starter names. The new preview passed 24 general mock tests, one pilot mock and 66 focused Bun tests.
