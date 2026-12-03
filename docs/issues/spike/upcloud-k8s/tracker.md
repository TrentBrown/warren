# Branch Tracker - spike/upcloud-k8s

**Spec:** [`spec.md`](spec.md)
**Plan:** [`plan.md`](plan.md)
**Issues:** [`issues.md`](issues.md)
**Created:** 2026-12-02

## Rubric Status

| # | Criterion (short) | Status | Review | Notes |
|---|-------------------|--------|----|-------|
| R1 | Subscription token reaches run pods | EVIDENCE | - | P1 / I-1. pod-env + event-scrub tests; live: CLAUDE_CODE_OAUTH_TOKEN only in run-pod env (evidence/p9-isolation.txt) |
| R2 | Placeholder-only upcloud overlay renders | EVIDENCE | - | scripts/upcloud-overlay.test.ts; evidence/p2-overlay-render-check.txt |
| R3 | E2E subscription run on UKS | EVIDENCE | - | run_n4665nqchvsf (evidence/p8-e2e-run.txt) + 7 more runs incl. gVisor; pod env names in evidence/p9-isolation.txt |
| R4 | Latency, density, scale-down measured | EVIDENCE | - | evidence/p10-latency.tsv, p11-density.txt; issue #1 final comment |
| R5 | Isolation verified or ruled out | EVIDENCE | - | evidence/p9-isolation.txt, p12-gvisor.txt, p5-cluster-facts.txt |
| R6 | Spend ≤ ~$50, teardown verified | EVIDENCE | - | $0.57 from upctl account billing; all clusters, volumes, networks deleted (issue #1 final comment); credential revocation listed for Trent |
| R7 | Recommendation + runbook | EVIDENCE | - | issue #1 final comment; docs/RUNBOOK-K8S.md §10 |

## Review Log

Append pull-request review boundary entries here.
