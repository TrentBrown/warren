# Issues - tb-coordinator-identity

**Feature:** `tb-coordinator-identity`
**Spec:** [`spec.md`](spec.md)
**Plan:** [`plan.md`](plan.md)
**Created:** 2026-12-07

Operational task breakdown derived from the plan. One delivery PR
(TrentBrown/warren#23).

## I-1 - Storage, repo and domain

- **Status:** open
- **Estimate:** unknown
- **Plan steps:** P1, P2, P3
- **Rubric criteria:** R1, R3, R4, R8
- **Depends on:** none
- **PR:** -

Tables, migrations, ID prefix, repo, domain module and cursor.

## I-2 - HTTP surface and dispatch tag

- **Status:** open
- **Estimate:** unknown
- **Plan steps:** P4, P5
- **Rubric criteria:** R1, R2, R3, R4, R5, R7
- **Depends on:** I-1
- **PR:** -

Coordinator routes, `POST /runs` `coordinatorId`, retry inheritance,
instance capability.

## I-3 - SDK and CLI

- **Status:** open
- **Estimate:** unknown
- **Plan steps:** P6, P7
- **Rubric criteria:** R2, R6, R11
- **Depends on:** I-2
- **PR:** -

Client methods, `warren coordinator`, `warren runs`, `warren run --parent`.

## I-4 - Docs, gates, PR and #22 rebase

- **Status:** open
- **Estimate:** unknown
- **Plan steps:** P8, P9, P10
- **Rubric criteria:** R7, R9, R10, R11
- **Depends on:** I-3
- **PR:** -

Design record, generated references, gates, PR, rebase onto #22.
