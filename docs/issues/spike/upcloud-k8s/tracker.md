# Branch Tracker - spike/upcloud-k8s

**Spec:** [`spec.md`](spec.md)
**Plan:** [`plan.md`](plan.md)
**Issues:** [`issues.md`](issues.md)
**Created:** 2026-12-02

## Rubric Status

| # | Criterion (short) | Status | Review | Notes |
|---|-------------------|--------|----|-------|
| R1 | Subscription token reaches run pods | IMPLEMENTED | - | P1 / I-1. Commit 'feat(k8s): forward the Claude subscription token to run pods'; pod-env + event-scrub tests pass |
| R2 | Placeholder-only upcloud overlay renders | IMPLEMENTED | - | P2 / I-2. scripts/upcloud-overlay.test.ts; evidence/p2-overlay-render-check.txt |
| R3 | E2E subscription run on UKS | NOT YET | - | P6, P8 / I-4, I-5 |
| R4 | Latency, density, scale-down measured | NOT YET | - | P10, P11 / I-6 |
| R5 | Isolation verified or ruled out | NOT YET | - | P5, P9, P12 / I-4, I-5, I-7 |
| R6 | Spend ≤ ~$50, teardown verified | NOT YET | - | P5, P13 / I-4, I-8 |
| R7 | Recommendation + runbook | NOT YET | - | P14 / I-8 |

## Review Log

Append pull-request review boundary entries here.
