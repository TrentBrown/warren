# Issues - tb-uks-starter

**Feature:** tb-uks-starter
**Created:** 2026-12-17
**Spec:** [spec.md](spec.md)
**Plan:** [plan.md](plan.md)

## I-1 - Pilot kit

- **Status:** implemented, review pending
- **Estimate:** small
- **Plan steps:** P1
- **Rubric criteria:** R1
- **Depends on:** none
- **PR:** -

Generate the bounded Starter pilot. Assert explicit kit values, success with fresh inputs and rejection of the previous worker plan, altered maximum and drift in each file with the required stage message and zero external calls. Verify owner, mode and existing file protections.

## I-2 - Shared module

- **Status:** implemented, review pending
- **Estimate:** small
- **Plan steps:** P2
- **Rubric criteria:** R2
- **Depends on:** none
- **PR:** -

Extend only the plan predicate and its guidance. Exercise mock validation for the exact Starter plan, other sizes, a near match and invalid bounds alongside the existing Cloud Native cases.

## I-3 - Preview

- **Status:** implemented, review pending
- **Estimate:** small
- **Plan steps:** P3
- **Rubric criteria:** R3
- **Depends on:** I-1, I-2
- **PR:** -

Check the pilot OpenTofu plan and its add-on bounds through the Kustomize renderer. Require exact, unambiguous autoscaler flags. Verify missing tool, mock, render and flag failures as specified in R3. Run the offline preview and standalone rehearsal with tools installed.

## I-4 - Cost model

- **Status:** implemented, review pending
- **Estimate:** small
- **Plan steps:** P4
- **Rubric criteria:** R4
- **Depends on:** none
- **PR:** -

Explain the pilot and rehearsal distinction. Source and calculate comparable costs, marginal hourly spend and exclusions.

## I-5 - Operator handoff

- **Status:** implemented, review pending
- **Estimate:** small
- **Plan steps:** P5
- **Rubric criteria:** R5
- **Depends on:** none
- **PR:** -

Document GitHub and UpCloud token creation, scopes, operator profile and six-file credential preparation, disk budgeting and the live decision checklist. Keep the existing preflight historical and require fresh evidence.
