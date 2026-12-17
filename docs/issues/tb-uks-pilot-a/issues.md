# Issues - tb-uks-pilot-a

**Feature:** tb-uks-pilot-a
**Created:** 2026-12-17
**Spec:** [spec.md](spec.md)
**Plan:** [plan.md](plan.md)

## I-1 - Mock plan

- **Status:** implemented, verification and review pending
- **Estimate:** medium
- **Plan steps:** P1
- **Rubric criteria:** R1
- **Depends on:** none
- **PR:** -

Build an argument-free preview under deploy/upcloud and scripts/uks. Stage the locked module with a fixed mock test, limit environment and validate the emitted plan. Test malformed shape, CLI refusal, cleanup and isolation with sentinel files.

## I-2 - Autoscaler

- **Status:** implemented, verification and review pending
- **Estimate:** medium
- **Plan steps:** P2
- **Rubric criteria:** R2
- **Depends on:** I-1
- **PR:** -

Pass the mock output to the local renderer. Reuse inspectAutoscaler and check inventory, service account and token binding. Test changed flags and unexpected resources.

## I-3 - Placement

- **Status:** implemented, verification and review pending
- **Estimate:** medium
- **Plan steps:** P3
- **Rubric criteria:** R3
- **Depends on:** I-2
- **PR:** -

Add a namespace and synthetic fixture with required anti-affinity and bounded resources. Test altered workload inputs, show conditional expectations and wire the rehearsal into check-uks.sh. Run the complete offline regression suite.

## I-4 - Operator decision

- **Status:** implemented, verification and review pending
- **Estimate:** medium
- **Plan steps:** P4
- **Rubric criteria:** R4
- **Depends on:** I-3
- **PR:** -

Write and link the guide and evidence form, tracing AC4 control by control including encrypted single-writer recovery, recorded pre-spend read-only plan and access review, and the four-hour first-charge deadline with two hours reserved. Separate required approvals from future measurements, explain Playpen dependencies and verify the diff against the no-live boundary.
