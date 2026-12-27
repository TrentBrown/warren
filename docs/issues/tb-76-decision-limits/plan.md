# Plan - tb-76-decision-limits

**Feature:** tb-76-decision-limits
**Spec:** [spec](spec.md)
**Design:** [design](design.md)
**Interview:** [interview](interview.md)
**Created:** 2026-12-26

## Inputs

The spec defines the five criteria. The design and interview explain the narrow evidence model.

## Strategy

Keep documentation and its executable examples together under docs/design. Use Bun's built-in test runner, a fixed clock and separate human and coordinator fixtures. Compare with the existing steering contract and coordinator rules. No connection to production code or live services.

## Steps

- **P1.** Document the default, opt-in, evidence, four decisions, precedence, accounting and audit. **Advances:** R1, R2, R3, R5.
- **P2.** Exercise the cases with typed offline data, refusal variants, expected reasons and audit assertions. **Advances:** R2, R3, R4, R5.
- **P3.** Review scope, run the focused test and project gates, then verify the pinned candidate with both reviewers and hosted CI. **Advances:** R1, R2, R3, R4, R5.

## Verification

Run the focused Bun test and check types and formatting. Inspect the diff for authority changes. Use the repository commit hook for the broad gate.

- **Final step:** Evaluate the rubric and report the unmerged result.
