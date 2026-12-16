# Issues - tb-uks-rehearsal

**Feature:** tb-uks-rehearsal
**Spec:** [spec.md](spec.md)
**Plan:** [plan.md](plan.md)
**Created:** 2026-12-16

## I-1 - Preview inputs and rendering

- **Status:** implemented, review pending
- **Estimate:** small
- **Plan steps:** P1
- **Rubric criteria:** R1, R2
- **Depends on:** none
- **PR:** -

Set the example and mock assertion to 2–10. Add a local overlay with synthetic versioned images and author identity. Build a Bun entry point with fixed inputs and strict plan mode. Render the overlay and autoscaler locally. Connect the mock preview workflow to the same command.

## I-2 - Validate the combined profile

- **Status:** implemented, review pending
- **Estimate:** small
- **Plan steps:** P2
- **Rubric criteria:** R1, R2, R3
- **Depends on:** I-1
- **PR:** -

Extract the reviewed fields from parsed documents. Verify namespaces, Services, Postgres, references, scale and quota. Feed literal environment values to the runtime pod builder. Add targeted negative mutations.

## I-3 - Rehearse bursts

- **Status:** implemented, review pending
- **Estimate:** medium
- **Plan steps:** P3
- **Rubric criteria:** R4, R5
- **Depends on:** I-2
- **PR:** -

Exercise admission against in-memory pod snapshots and the existing error mapper. Track work by ID under a virtual clock, simulate workers, enforce limits and verify bounded retries with explicit saturation fixtures.

## I-4 - Operator path

- **Status:** implemented, review pending
- **Estimate:** small
- **Plan steps:** P4
- **Rubric criteria:** R1, R2, R3, R4, R5, R6
- **Depends on:** I-3
- **PR:** -

Test the assembled command and negative cases, integrate checks in CI, and document usage and later operational gates for backup, restoration, rollout, failures, cleanup and inventory.
