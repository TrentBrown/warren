# Issues - tb-warren-token-and-model

**Feature:** `tb-warren-token-and-model`
**Spec:** [`spec.md`](spec.md)
**Plan:** [`plan.md`](plan.md)
**Created:** 2026-12-04

Operational task breakdown derived from the plan.

## I-1 - Redact git credentials from failure text (warren#6)

- **Status:** in-review
- **Estimate:** 3h
- **Plan steps:** P1, P2, P3, P4
- **Rubric criteria:** R1, R2, R3, R4
- **Depends on:** none
- **PR:** -

Export `scrubSecretText` and apply it at every FM2 site, with one leak test
per site through its injected runner (adding a seam where none exists).
workspace-init covers direct clone, mirror clone and mirror fetch with an
unknown-shape literal, plus a `ghs_` token case.

## I-2 - Pass and record the claude-code model; bump the CLI pin (warren#7)

- **Status:** in-review
- **Estimate:** 2h
- **Plan steps:** P5, P6, P7, P8, P9, P10
- **Rubric criteria:** R5, R6, R7, R8, R9, R10, R11
- **Depends on:** I-1
- **PR:** -

`--model` argv, observed-model write, cost-source test, Dockerfile pins,
then the PR and the three issue comments.
