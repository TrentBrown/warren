# Issues - tb-uks-readiness

**Feature:** tb-uks-readiness
**Created:** 2026-12-16
**Spec:** [spec.md](spec.md)
**Plan:** [plan.md](plan.md)

## I-1 - Image smoke

- **Status:** implemented, review pending
- **Estimate:** medium
- **Plan steps:** P1
- **Rubric criteria:** R1
- **Depends on:** none
- **PR:** -

Build and smoke-test the three images using a local-only harness. Test lifecycle failure handling.

## I-2 - Pilot kit

- **Status:** implemented, review pending
- **Estimate:** medium
- **Plan steps:** P2
- **Rubric criteria:** R2, R3
- **Depends on:** none
- **PR:** -

Prepare private pilot inputs from strict validated data. Render with local Kustomize and check the OpenTofu mock.

## I-3 - Local and external checks

- **Status:** implemented, review pending
- **Estimate:** medium
- **Plan steps:** P3
- **Rubric criteria:** R3, R4
- **Depends on:** I-2
- **PR:** -

Check private kit integrity and credential file prerequisites without live operations. Add explicit opt-in UpCloud and registry probes with synthetic response tests.

## I-4 - Coordinator behavior

- **Status:** implemented, review pending
- **Estimate:** medium
- **Plan steps:** P4
- **Rubric criteria:** R5
- **Depends on:** none
- **PR:** -

Verify a mapped capacity 429 with Retry-After and an accepted but unacknowledged job on loopback. Document observable outcomes and recovery.

## I-5 - Integration and handoff

- **Status:** implemented, review pending
- **Estimate:** medium
- **Plan steps:** P5
- **Rubric criteria:** R6
- **Depends on:** I-1, I-2, I-3, I-4
- **PR:** -

Integrate UKS preview and write the operator guide. Verify both reviews, resolve blockers, check hosted CI, publish the qualifying GateReeve summary and verify the PR description.
