# Branch Tracker - tb-uks-burst

**Spec:** [spec.md](spec.md)
**Plan:** [plan.md](plan.md)
**Issues:** [issues.md](issues.md)
**Created:** 2026-12-17

## Rubric Status

| # | Criterion | Status | Review | Notes |
|---|---|---|---|---|
| R1 | Synthetic overlay and node group | Implemented | Pending | P1 |
| R2 | First submission and backpressure | Implemented | Pending | P2 |
| R3 | Pod reservations and headroom | Implemented | Pending | P3 |
| R4 | Offline preview and adoption guide | Implemented | Pending | P4 |

## Review Log

Design review passed. Planning review clarified the scale-down flag, idle target after completion, separate approval gates and limits on fairness and durability. The third planning review passed. GateReeve recorded implementation authority.

## Verification

The new CLI test failed before implementation. The first integrated preview passed both the new group and the unchanged pilot. The focused burst checks passed after separating resource drift tests for init and agent. The [guide](../../uks-burst.md) describes pending manual checks. No live results claimed.
