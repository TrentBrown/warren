# Issues - tb-uks-burst

**Feature:** tb-uks-burst
**Created:** 2026-12-17
**Spec:** [spec.md](spec.md)
**Plan:** [plan.md](plan.md)

## I-1 - Configuration

- **Status:** implemented, verification and review pending
- **Estimate:** medium
- **Plan steps:** P1
- **Rubric criteria:** R1
- **Depends on:** none
- **PR:** -

Add a separate Kustomize burst patch to the synthetic graph and inspect both admission profiles without relaxing the original contract. Exercise the independent Chicago group via an additional OpenTofu mock case. Check the rendered add-ons and reject drift.

## I-2 - Admission

- **Status:** implemented, verification and review pending
- **Estimate:** medium
- **Plan steps:** P2
- **Rubric criteria:** R2
- **Depends on:** I-1
- **PR:** -

Use the provider snapshot with project resources and the real error mapping. Test serial batches plus competing pressure, project and global refusals with no automatic resubmission.

## I-3 - Resource fit

- **Status:** implemented, verification and review pending
- **Estimate:** medium
- **Plan steps:** P3
- **Rubric criteria:** R3
- **Depends on:** I-2
- **PR:** -

Verify both containers and namespace quota. Derive bounded illustrative demand for ordinary, 8 GiB and mixed jobs from effective resources. Exercise a constrained ceiling and negative cases.

## I-4 - Offline delivery

- **Status:** implemented, verification and review pending
- **Estimate:** medium
- **Plan steps:** P4
- **Rubric criteria:** R4
- **Depends on:** I-3
- **PR:** -

Integrate a standalone CLI and pipe the mock output into it in check-uks.sh. Check bad arguments, plan and graph, synthetic identifiers, offline diagnostics, and document the AC4 admission, durability and fairness limits, account review, provider clearance and live verification prerequisites.
