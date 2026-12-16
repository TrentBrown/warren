# Branch Tracker - tb-uks-rehearsal

**Spec:** [spec.md](spec.md)
**Plan:** [plan.md](plan.md)
**Issues:** [issues.md](issues.md)
**Created:** 2026-12-16

## Rubric Status

| # | Criterion (short) | Status | Review | Notes |
|---|---|---|---|---|
| R1 | Offline entry | IMPLEMENTED | - | P1, P2, P4 |
| R2 | Worker range | IMPLEMENTED | - | P1, P2, P4 |
| R3 | Deployment wiring | IMPLEMENTED | - | P2, P4 |
| R4 | Burst model | IMPLEMENTED | - | P3, P4 |
| R5 | Backpressure | IMPLEMENTED | - | P3, P4 |
| R6 | Operator handoff | IMPLEMENTED | - | P4 |

## Review Log

Independent design review passed. No provisioning.

Round one requested proof of agent Git identity, rejection of indirect service account configuration and candidate-bound build and lint evidence. The revision exercises the production identity helper, checks all four variables on the agent, rejects unresolved Kubernetes inputs and adds regression tests. The nested-resource test resolves the temporary directory's physical path. The final candidate needs fresh verification and review.

Round two cleared the initial blockers. Added server transport resolution to detect Unix socket overrides, including a test for an indirect override. Added regular-file checks and symlink tests for the two add-on inputs.

Round three requested control-plane authentication checks and before-and-after tests. The disabled mount test failed on 84ddb56d and passed with the fix. The revision checks the server token mount, trust bundle, account binding and run permissions separately from the agent's disabled automount. Verification replays bad renders against the earlier commits and the candidate.

Round four cleared the control-plane and evidence findings. A valid split Role failed on 565a207c. The check now combines explicit permissions across applicable rules. The regression test covers separate read and write grants, the wrong API group or resource and restrictions to named objects.

Round five confirmed the split Role fix and identified a quota scope gap. A quota restricted to Terminating pods failed the new regression test on badf4bdd. The fix requires a namespace-wide 50-pod quota and tests both scope syntax forms.
