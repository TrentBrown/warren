# Branch Tracker - tb-uks-pilot-a

**Spec:** [spec.md](spec.md)
**Plan:** [plan.md](plan.md)
**Issues:** [issues.md](issues.md)
**Created:** 2026-12-17

## Rubric Status

| # | Criterion | Status | Review | Notes |
|---|---|---|---|---|
| R1 | Isolated plan | Implemented | Pending | Locked provider, four resources and isolated environment |
| R2 | Autoscaler | Implemented | Pending | Local Kustomize output, RBAC bindings and bounded flags |
| R3 | Scheduling | Implemented | Pending | Restricted synthetic pods and negative tests |
| R4 | Operation | Implemented | Pending | [Guide and operator record](../../uks-pilot-a.md) |

## Review Log

The design passed. The first specification review identified three missing acceptance conditions. The revised spec requires encryption, a recorded read-only plan and access review, and deadlines anchored to first charge. The second planning review and implementation gate passed.

## Verification

The first focused test failed without the new module. The focused suite subsequently passed, followed by the integrated offline preview and its 80 tests. No operator input or live test result is claimed.
## Isolated verification

The first GateReeve verification failed to start the locked provider in the nested scratch directory. Reproduced with a long TMPDIR. Resolving the provider socket relative to the private work directory passed the same real mock test, without leaving managed scratch. The CLI regression test now exercises a long path and checks the working and temporary directories.
## Independent review · round 1

Corrected three blockers and a diagnostic follow-up. All six add-on API versions and both binding groups are checked. Shared manifest helpers no longer load Warren application modules in the preview. A Bun build checks the local import graph. General tests skip only the two render cases when kubectl is absent. The dedicated UKS script still requires it. The CLI reports the failed OpenTofu stage or a bounded validation message. The new regression tests failed before the fixes and all five focused tests now pass. Without kubectl, three pass and two skip.
