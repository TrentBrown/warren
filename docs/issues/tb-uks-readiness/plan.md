# Plan - tb-uks-readiness

**Feature:** tb-uks-readiness
**Created:** 2026-12-16
**Spec:** [spec.md](spec.md)
**Design:** [design.md](design.md)
**Interview:** [interview.md](interview.md)

## Inputs

Use the merged UKS rehearsal, reviewed design and acceptance criteria.

## Strategy

Keep tools beside the UKS scripts. Use fixtures and loopback for all live dependencies, and real Docker only on the build host. Maintain the production configuration and dispatch interface.

## Steps

- **P1.** Build and smoke-test the three images using a local-only harness. Test lifecycle failure handling. **Advances:** R1.
- **P2.** Prepare private pilot inputs from strict validated data. Render with local Kustomize and check the OpenTofu mock. **Advances:** R2, R3.
- **P3.** Check private kit integrity and credential file prerequisites without live operations. Add explicit opt-in UpCloud and registry probes with synthetic response tests. **Advances:** R3, R4.
- **P4.** Verify a mapped capacity 429 with Retry-After and an accepted but unacknowledged job on loopback. Document observable outcomes and recovery. **Advances:** R5.
- **P5.** Integrate UKS preview and write the operator guide. Verify both reviews, resolve blockers, check hosted CI, publish the qualifying GateReeve summary and verify the PR description. **Advances:** R6.

## Verification

Run the repository gates, explicit local image smoke tests, mocked preview and focused tests. Require hosted CI, Docker build and UKS preview on the reviewed commit.

**Final step:** Confirm a ready, unmerged PR with independent GateReeve reviews and no provisioning.
