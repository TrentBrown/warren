# Branch Tracker - tb-9-k8s-doctor

**Spec:** [spec.md](spec.md)
**Plan:** [plan.md](plan.md)
**Issues:** [issues.md](issues.md)
**Created:** 2026-12-15

## Rubric Status

| # | Criterion (short) | Status | Review | Notes |
|---|-------------------|--------|----|-------|
| R1 | CLI | IMPLEMENTED | - | P1, P4 / I-1, I-4 |
| R2 | Subjects | IMPLEMENTED | - | P2, P4 / I-2, I-4 |
| R3 | Network | IMPLEMENTED | - | P3, P4 / I-3, I-4 |
| R4 | Runtime | IMPLEMENTED | - | P3, P4 / I-3, I-4 |
| R5 | Scoped callback | IMPLEMENTED | - | P2, P4 / I-2, I-4 |
| R6 | Operator rehearsal | IMPLEMENTED | - | P1, P4 / I-1, I-4 |

## Review Log

The second design review passed. The fifth planning assessment left policy selection and run-state binding concerns. The recorded goal judgment requires selector validation and loopback tests against a conflicting profile. Focused tests passed with a mock kubectl and local HTTP server. A proxy can affect the loopback request on Bun, so the command rejects proxy settings before making requests. Live acceptance is deferred.

Round 1 on 3f82b8e1 identified a code-health size failure in subjects.ts. Split snapshot parsing into policies.ts. Added command-specific JSON failure semantics and a real Bun argument test with an offline socket stub. Recheck against the revised commit.

Round 2 on 77e6a135 resolved code health and identified malformed run IDs reaching the API. A CLI regression test reproduced the exit 1 on truncation. Both IDs now use Warren's canonical run ID validator before any probe.
