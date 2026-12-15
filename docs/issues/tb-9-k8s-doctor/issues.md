# Issues - tb-9-k8s-doctor

**Feature:** `tb-9-k8s-doctor`
**Spec:** [spec.md](spec.md)
**Plan:** [plan.md](plan.md)

Tracker [Warren #9](https://github.com/TrentBrown/warren/issues/9).

## I-1 - Command and output

- **Status:** implemented, review pending
- **Estimate:** unknown
- **Plan steps:** P1
- **Rubric criteria:** R1, R6
- **Depends on:** none
- **PR:** -

Add the doctor subcommand and CLI compatibility tests.

## I-2 - Bounded observation

- **Status:** implemented, review pending
- **Estimate:** unknown
- **Plan steps:** P2
- **Rubric criteria:** R2, R5
- **Depends on:** none
- **PR:** -

Implement subject checks, scoped callback and continuity tests.

## I-3 - Isolation and runtime

- **Status:** implemented, review pending
- **Estimate:** unknown
- **Plan steps:** P3
- **Rubric criteria:** R3, R4
- **Depends on:** I-2
- **PR:** -

Check network, process, ServiceAccount, images and runtime class.

## I-4 - Operator rehearsal

- **Status:** implemented, review pending
- **Estimate:** unknown
- **Plan steps:** P4
- **Rubric criteria:** R1, R2, R3, R4, R5, R6
- **Depends on:** I-1, I-2, I-3
- **PR:** -

Exercise the full command offline and document future acceptance.
