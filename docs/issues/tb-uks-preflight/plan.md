# Plan - tb-uks-preflight

**Feature:** tb-uks-preflight
**Created:** 2026-12-16
**Spec:** [spec.md](spec.md)
**Design:** [design.md](design.md)
**Interview:** [interview.md](interview.md)

## Inputs

Use the merged UKS rehearsal, reviewed design and acceptance criteria.

## Strategy

Use existing tools in a separate worktree based on 106dbe9e for the entire preflight. Keep private files and raw results outside Git. Operate on the pinned release, separate local testing from publication, and record only redacted evidence.

## Steps

- **P1.** Verify the pinned release using a clean build, smoke and scan. **Advances:** R1.
- **P2.** Verify public Chicago UKS support, price and capacity including the third worker and network non-overlap. **Advances:** R2.
- **P3.** Stage a private draft independently. Prepare and check the real kit on confirmed inputs independently of the capacity verdict. **Advances:** R3.
- **P4.** Check anonymous GHCR access independently. Publication requires successful P1 (I-1) and the R4 registry prerequisites including set-wide verification of all three target tags before the first write, independent pull and writer access for all three packages before the first write, owner, visibility and exclusive writer confirmation. It is independent of P2 and P3. Require independent readback. Run the pilot probe with checked P3 inputs even if P2 reports adverse results. **Advances:** R4.
- **P5.** Deliver the sanitized operator decision and gate evidence independently, including blockers when earlier steps are incomplete. **Advances:** R5.

The issue dependencies list prerequisites for starting. P1, P2, P3 draft, P4 anonymous checks and P5 reporting can start independently. Block only the dependent actions listed in each issue. Only a positive recommendation requires success on every prerequisite.

## Verification

Run the repository gates, explicit local image smoke tests, mocked preview and focused tests. Require applicable hosted CI and Docker build on the reviewed commit for ready delivery.

**Final step:** Confirm a ready unmerged PR with independent reviews or a parked draft identifying external blockers. Never provision.
