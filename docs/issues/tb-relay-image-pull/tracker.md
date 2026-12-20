# Branch Tracker - tb-relay-image-pull

**Spec:** [`spec.md`](spec.md)
**Plan:** [`plan.md`](plan.md)
**Issues:** [`issues.md`](issues.md)
**Created:** 2026-12-20

## Rubric Status

| # | Criterion (short) | Status | Review | Notes |
|---|-------------------|--------|----|-------|
| R1 | Relay template | Implemented | Pending | P1, P2 / I-1 |
| R2 | Negative inputs | Implemented | Pending | P1, P2 / I-1 |
| R3 | Isolation | Implemented | Pending | P1, P2 / I-1 |
| R4 | Lifecycle | Implemented | Pending | P3 / I-2 |
| R5 | Node evidence | Implemented | Pending | P3 / I-2 |

## Review Log

Independent design and specification reviews passed. Implementation authorization recorded.

## Verification

The new positive CLI test failed before the renderer accepted the option.
The focused remote suite then passed 12 tests. Three synthetic renders
(omitted and both reserved names) passed offline Kubernetes OpenAPI v2
structural checks on each of 16 objects, with IntOrString treated as a
union. No admission, node, registry or deployment qualification is claimed.
