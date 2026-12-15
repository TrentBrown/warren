# Issues - tb-10-upcloud-uks

**Feature:** `tb-10-upcloud-uks`
**Spec:** [spec.md](spec.md)
**Plan:** [plan.md](plan.md)
**Created:** 2026-12-15

Tracker [Warren #10](https://github.com/TrentBrown/warren/issues/10).

## I-1 - Define UKS resources and test mock plans

- **Status:** implemented, review pending
- **Estimate:** unknown
- **Plan steps:** P1
- **Rubric criteria:** R1, R2, R3, R5
- **Depends on:** none
- **PR:** -

Implement the network, filter, cluster, worker groups, provider lock and non-secret output contract. Verify the supported plans and failure cases.

## I-2 - Render and verify cluster add-ons

- **Status:** implemented, review pending
- **Estimate:** unknown
- **Plan steps:** P2
- **Rubric criteria:** R3, R4, R5, R6
- **Depends on:** I-1
- **PR:** -

Wire and exercise Kustomize with fixture cluster data. Check default and optional resources and the existing Warren overlay.

## I-3 - Rehearse the operator handoff

- **Status:** implemented, review pending
- **Estimate:** unknown
- **Plan steps:** P3
- **Rubric criteria:** R5, R6
- **Depends on:** I-1, I-2
- **PR:** -

Document the entry point and future live steps. Exercise the preview without credentials and verify local artifact exclusions.
