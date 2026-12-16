# Plan - tb-uks-preflight

**Feature:** tb-uks-preflight
**Created:** 2026-12-16
**Spec:** [spec.md](spec.md)
**Design:** [design.md](design.md)
**Interview:** [interview.md](interview.md)

## Inputs

Use the merged UKS rehearsal, reviewed design and acceptance criteria.

## Strategy

Use existing tools in a separate worktree based on 106dbe9e for the entire preflight. Keep private files and raw results outside all checkouts and ignored paths. Operate on the pinned release, separate local testing from publication, and record only redacted evidence.

## Steps

- **P1.** Verify the pinned release using a clean build, smoke and scan. **Advances:** R1.
- **P2.** Verify public Chicago UKS support, price and capacity including the third worker and network non-overlap. Record separate spend and duration verdicts including cleanup. **Advances:** R2.
- **P3.** Stage a private draft independently in an owner-only directory outside all checkouts. Verify the handling of credentials and private values across every channel. Prepare and check the real kit on confirmed inputs independently of the capacity verdict. **Advances:** R3.
- **P4.** Check anonymous GHCR access independently. Publication requires successful P1 (I-1) and the R4 registry prerequisites including set-wide verification of all three target tags before the first write, independent pull and writer access for all three packages before the first write, owner, visibility and exclusive writer confirmation. It is independent of P2 and P3. Require independent readback. Run the pilot probe with checked P3 inputs even if P2 reports adverse results. Record the ordered redacted pre-write decision for the full set, each operation and readback, or a blocked decision and zero writes. For a read-only success verify three existing images and unchanged digests, record zero writes and omit writer-specific evidence. **Advances:** R4.
- **P5.** Deliver the sanitized operator decision and gate evidence independently, including blockers when earlier steps are incomplete. Require zero exit status for bun --no-env-file scripts/uks/rehearse.ts and deploy/upcloud/check-uks.sh on the pinned source. Require 17 mocked OpenTofu tests including example and production, the additional pilot test, Kustomize preview and the complete bun test scripts/uks scripts/upcloud-scripts.test.ts scripts/render-upcloud-addons.test.ts suite with no failures or skips. Require bun run check:all --bail via the commit hook on the docs candidate. Missing or failed local gates block both go and ready delivery regardless of hosted CI. **Advances:** R5.

The issue dependencies list prerequisites for starting. P1, P2, P3 draft, P4 anonymous checks and P5 reporting can start independently. Block only the dependent actions listed in each issue. Both a positive recommendation and a ready PR require verified success on every preflight prerequisite, including all local gates. A complete no-go handoff can satisfy R5 alone. It cannot qualify acceptance or ready delivery.

## Verification

Run the repository gates, explicit local image smoke tests, mocked preview and focused tests. Require applicable hosted CI and Docker build on the reviewed commit for ready delivery.

**Final step:** If a required check fails or remains unverified, record a no-go and park the draft PR listing the blockers. Only after a positive preflight, qualified acceptance, passing local gates and hosted CI, both independent reviews and a published review summary may the PR be marked ready. Leave it unmerged. Never provision.
