# Issues - tb-coordinator-attention

**Feature:** `tb-coordinator-attention`
**Spec:** [`spec.md`](spec.md)
**Plan:** [`plan.md`](plan.md)
**Created:** 2026-12-07

Operational task breakdown derived from the plan. One delivery PR
(TrentBrown/warren#27).

## I-1 - Heartbeat, attention rule and cursor

- **Status:** in-review
- **Estimate:** unknown
- **Plan steps:** P1, P2, P3, P4
- **Rubric criteria:** R1, R2, R3
- **Depends on:** none
- **PR:** #30

Shared heartbeat, wire vocabulary, config key, repo reads, attention module,
fingerprint, service and handler wiring.

## I-2 - SDK and CLI wait --parent

- **Status:** in-review
- **Estimate:** unknown
- **Plan steps:** P5, P6
- **Rubric criteria:** R4, R5
- **Depends on:** I-1
- **PR:** #30

`waitForCoordinatorChange`, `warren wait --parent`, duration timeouts,
`runs --parent` attention column, JSON contract entries.

## I-3 - Docs, gates and delivery

- **Status:** in-review
- **Estimate:** unknown
- **Plan steps:** P7, P8
- **Rubric criteria:** R6, R7, R8
- **Depends on:** I-2
- **PR:** #30

Capability flag, design record, regenerated references, gates, PR, reviews,
issue comment and manager report.
