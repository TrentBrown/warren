# Issues - tb-cli-json-output

**Feature:** `tb-cli-json-output`
**Spec:** [`spec.md`](spec.md)
**Plan:** [`plan.md`](plan.md)
**Created:** 2026-12-07

Operational task breakdown derived from the plan.

## I-1 - `--json` on every command and a resumable tail cursor (warren#22)

- **Status:** in-review
- **Estimate:** 1d
- **Plan steps:** P1, P2, P3, P4, P5, P6, P7
- **Rubric criteria:** R1, R2, R3, R4, R5, R6, R7, R8, R9, R10, R11, R12
- **Depends on:** none
- **PR:** #24

The `warren.cli/v1` contract module, the global flag, the tail cursor and
bounded-page reader, json branches in every command, the contract rendered
into the generated reference, the guide doc, enforcement tests, the server
defect issue and the PR release note.
