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
| R3 | E2E subscription run on UKS | EVIDENCE | - | run_n4665nqchvsf succeeded on cluster #1; evidence/p8-e2e-run.txt. Pod env names captured on the isolation run (evidence/p9-isolation.txt) |
| R4 | Latency, density, scale-down measured | BLOCKED | - | 3 warm-path samples (54.2 s first pull, 4.3 s, 5.4 s). Cold/placeholder/density/scale-down blocked: UKS scaled nodes never joined (cluster #1) and cluster #2's API never answered |
| R5 | Isolation verified or ruled out | PARTIAL | - | NetworkPolicy, securityContext, SA token, callback token, Docker, storage verified (evidence/p9-isolation.txt, p5-cluster-facts.txt). gVisor timebox not yet run |
| R6 | Spend ≤ ~$50, teardown verified | IN PROGRESS | - | $0.28 billed to spike resources so far; both clusters and their volumes deleted; private network kept for a retry |
| R7 | Recommendation + runbook | NOT YET | - | P14 / I-8 |

## Review Log

Append pull-request review boundary entries here.
