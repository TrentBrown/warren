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

## Independent review · round 1

The reviewers requested clearer automatic dispatch limits and unambiguous mock input. A duplicate mapping with conflicting groups passed before the fix. Raw stdin regression cases now reject that input, nested duplicates and escaped duplicate keys without echoing data. The guide distinguishes manual submissions from the per-instance automatic gate and its operating window. The fixture now stages only the known graph. The report names the count present when the next submission is refused. All 15 focused CLI and input checks passed.

## Independent review · round 2

Both reviewers confirmed the earlier fixes. A fractional worker ceiling rounded to 20 during JSON parsing and passed the check. The renderer now checks both original number tokens. Regression cases cover rounding in both bounds and exponent notation.
