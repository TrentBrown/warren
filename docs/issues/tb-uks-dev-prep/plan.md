# Plan - tb-uks-dev-prep

**Feature:** tb-uks-dev-prep
**Created:** 2026-12-18

## Inputs

Use [criteria](spec.md), [design](design.md) and [decisions](interview.md).

## Strategy

Build an independent renderer and prepare image inputs without invoking a container engine. Use the production pod builder and workspace init in local tests. Review the resulting manifests against the fixed mandate.

## Steps

- **P1.** Add static UKS example, image preparation, deterministic fixture and strict offline input handling under deploy/upcloud and scripts/uks. **Advances:** R1, R2.
- **P2.** Render isolated namespaces, denial and allow rules, control and Postgres with dedicated storage and required secrets. Require evidence of encryption and Retain reclaim policy on each actual Warren, PostgreSQL and run fixture volume before use. **Advances:** R3, R4.
- **P3.** Add quota, scoped RBAC, fail-closed admission and explicit opt-in. Verify the enabled RBAC, quota and policy together accept a compliant Warren-built pod. Test locked and invalid cases offline. **Advances:** R2, R3, R5.
- **P4.** Test production wiring, local fixture clone and invalid inputs. Document private access, deployment preconditions, recovery and remaining integration. **Advances:** R1, R2, R3, R4, R5, R6.

- **P5.** Replace image-local fixture copies with one marked bare origin. Enforce the shared mounts and absolute path via admission, then verify tracked success mode, exact marker, clone, claim, receipt and denial behavior. **Advances:** R7.

- **P6.** Isolate the retained run fixture on RWO, prepare a matching immutable main seed, disable PRs and test production finalize, reap and independent post-release checks of the retained claim directory, matching receipt for that run ID and sole commit parent equal to the immutable main SHA before opt-in. Test AC7 from the retained pushed branch after workspace removal using the specified raw bytes and every mismatch in R7. **Advances:** R2, R4, R6, R7.

## Verification

Run focused Bun tests, inspect generated manifests and exercise policy expressions offline. Use repository pre-commit checks, mandatory local verification, dependency scan, paired review and hosted CI. Keep draft until qualified with no-automerge set. Do not merge.

- **Final step:** Evaluate the rubric and report results and limits.
