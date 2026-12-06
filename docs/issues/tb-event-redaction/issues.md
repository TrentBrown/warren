# Issues - tb-event-redaction

**Feature:** `tb-event-redaction`
**Spec:** [`spec.md`](spec.md)
**Plan:** [`plan.md`](plan.md)
**Created:** 2026-12-05

Operational task breakdown derived from the plan.

## I-1 - Scrub credentials from stored run events (warren#8)

- **Status:** in-review
- **Estimate:** 3h
- **Plan steps:** P1, P2, P2a, P3, P4, P5, P6, P7
- **Rubric criteria:** R1, R2, R3, R4, R5, R6, R7, R8, R9, R10, R11, R12
- **Depends on:** none
- **PR:** -

`scrubPersistedPayload` in the event scrubber, applied in
`EventsRepo.append`; scrubber, repository and stored-row classification
tests; projection test updates; CHANGELOG; the PR with the first-check
section and the two issue comments.
