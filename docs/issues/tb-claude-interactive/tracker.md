# Branch Tracker - tb-claude-interactive

**Spec:** [spec.md](spec.md)
**Plan:** [plan.md](plan.md)
**Issues:** [issues.md](issues.md)
**Created:** 2026-12-18

## Rubric Status

| # | Criterion | Status | Review | Notes |
|---|---|---|---|---|
| R1 | Worker | Implemented | Pending | I-2 |
| R2 | Confirmation | Implemented | Pending | I-3 |
| R3 | Identity | Implemented | Pending | I-1, I-3 |
| R4 | Termination | Implemented | Pending | I-1, I-2, I-3 |
| R5 | Eligibility | Implemented | Pending | I-1, I-3 |
| R6 | Isolation | Implemented | Pending | I-2, I-3 |

## Review Log

Independent design review passed and the spec validated.

The first spec review found overlapping and incomplete pass and fail conditions. The revised rubric gives failures precedence and requires the full criterion. The second review and implementation gate passed.

## Verification

The initial focused run passed 56 Bun tests. Corrected a test HTTP double's type and simplified the deadline test after static checks. The two focused Chromium checks passed with the matching browser installed, including the production exclusion check. The full local rendered suite passed 209 checks and skipped the CI-only golden comparison. No live worker or sign-in was exercised.

The first local verification exposed a governed UI build configuration edit. Removing the need for that edit keeps the existing configuration intact. The entrypoint integration tests consume the shared fixture through a narrow interface. Added a signal registration failure case. All 57 focused tests passed.

## Independent review, round 1

One reviewer passed the feature. The other identified late claims and repeated clicks after refusal. Both accepted the move of the lifecycle tests and the full browser suite as coverage of the focused checks.

Two new tests failed on delayed first admission and repeated claims at the deadline. The wait now starts when the worker is created and every claim checks the current deadline. The lifecycle and entrypoint suites passed 59 tests with the page checks.

At f7f8030e the development-page Chromium spec reproduced a double-click on Signed in only restarting the exercise. It expected the status to contain "could not be confirmed" and got "Awaiting sign-in". The closed state now keeps the preceding step name so the page can keep disabled controls in place. Both browser checks passed after the fix.

## Independent review, round 2

Both reviewers confirmed the two fixes. One found a cancellation after expiry could change the displayed reason before the next tick. Four tests reproduced cancellation instead of timeout or expiry at 794f813b. Cancellation now checks time, and the common guard gives an elapsed deadline precedence over a simultaneous change or loss of the target. All 63 focused tests passed, including actions at equality and ten seconds late.
