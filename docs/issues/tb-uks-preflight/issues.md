# Issues - tb-uks-preflight

**Feature:** tb-uks-preflight
**Created:** 2026-12-16
**Spec:** [spec.md](spec.md)
**Plan:** [plan.md](plan.md)

## I-1 - Image verification

- **Status:** open
- **Estimate:** medium
- **Plan steps:** P1
- **Rubric criteria:** R1
- **Depends on:** none
- **PR:** -

Verify the pinned release using a clean build, smoke and scan.

## I-2 - Capacity

- **Status:** open
- **Estimate:** medium
- **Plan steps:** P2
- **Rubric criteria:** R2
- **Depends on:** none
- **PR:** -

Verify public Chicago UKS support, price and capacity including the third worker and network non-overlap.

## I-3 - Operator inputs

- **Status:** open
- **Estimate:** medium
- **Plan steps:** P3
- **Rubric criteria:** R3
- **Depends on:** none
- **PR:** -

Stage a private draft independently. Prepare and check the real kit on confirmed inputs independently of the capacity verdict.

## I-4 - Registry

- **Status:** open
- **Estimate:** medium
- **Plan steps:** P4
- **Rubric criteria:** R4
- **Depends on:** none
- **PR:** -

Check anonymous GHCR access independently. Publication requires successful P1 (I-1) and the R4 registry prerequisites including set-wide verification of all three target tags before the first write, independent pull and writer access for all three packages before the first write, owner, visibility and exclusive writer confirmation. It is independent of P2 and P3. Require independent readback. Run the pilot probe with checked P3 inputs even if P2 reports adverse results.

## I-5 - Decision record

- **Status:** open
- **Estimate:** medium
- **Plan steps:** P5
- **Rubric criteria:** R5
- **Depends on:** none
- **PR:** -

Deliver the sanitized operator decision and gate evidence independently, including blockers when earlier steps are incomplete.
