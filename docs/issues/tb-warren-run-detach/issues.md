# Issues — Warren run detach

**Feature:** `tb-warren-run-detach`
**Spec:** [spec.md](spec.md)
**Plan:** [plan.md](plan.md)
**Created:** 2026-12-15

## I-1 - Native detached dispatch

- **Status:** open
- **Estimate:** small
- **Plan steps:** P1, P2
- **Rubric criteria:** R1, R2, R3
- **Depends on:** none
- **PR:** -

Add the flag, error semantics, documentation and disposable-fixture tests.

## I-2 - Coordinator packs

- **Status:** open
- **Estimate:** small
- **Plan steps:** P3
- **Rubric criteria:** R4
- **Depends on:** I-1
- **PR:** -

Use native dispatch in both packages, preserve governed paths and prove parity.
