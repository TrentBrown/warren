# Issues - tb-uks-preflight

**Feature:** tb-uks-preflight
**Created:** 2026-12-16
**Spec:** [spec.md](spec.md)
**Plan:** [plan.md](plan.md)

## I-1 - Image verification

- **Status:** verification pending for the new revision
- **Estimate:** medium
- **Plan steps:** P1
- **Rubric criteria:** R1
- **Depends on:** none
- **PR:** #45

Verify the pinned release using a clean build, smoke and scan.

## I-2 - Capacity

- **Status:** blocked on account and node evidence
- **Estimate:** medium
- **Plan steps:** P2
- **Rubric criteria:** R2
- **Depends on:** none
- **PR:** #45

Verify public Chicago UKS support, price and capacity including the third worker and network non-overlap. Check Starter eligibility, physical disk, peak memory, CPU and schedulable headroom per worker for worst permitted co-location under R2. Record separate spend and duration verdicts including cleanup.

## I-3 - Operator inputs

- **Status:** blocked on operator inputs
- **Estimate:** medium
- **Plan steps:** P3
- **Rubric criteria:** R3
- **Depends on:** none
- **PR:** #45

Preserve the older evidence separately. Start independently with synthetic data only. Verify the intended encrypted mount and backing store before staging private data, including drafts. Require the guard to refuse both a missing mount and a different encrypted store at the same path without writing the marker. Without verified protection leave the existing draft unused, stage nothing real and block R3. Only after verification re-create the private Starter draft in that mount outside all checkouts. Verify the handling of credentials and private values across every channel. Prepare and check the real kit on confirmed inputs independently of the capacity verdict. Update the private storage procedure and test it locally with synthetic data. Require the actual encrypted mount, pre-transfer encryption, independent key custody and isolated recovery evidence under R3. Retain a no-go on any gap, even if the local rehearsal passes. No machine-wide encryption check.

## I-4 - Registry

- **Status:** blocked on publication prerequisites
- **Estimate:** medium
- **Plan steps:** P4
- **Rubric criteria:** R4
- **Depends on:** none
- **PR:** #45

Check anonymous GHCR access independently. Before any set-wide decision permitting writes, require and record dated, redacted evidence of explicit operator clearance to upload all three GHCR images for this exact full Git revision to the intended packages. Ownership, access and exclusivity alone cannot confer clearance. Without it block all registry uploads and record zero writes. Read-only verification may proceed independently. Publication requires successful P1 (I-1) and the R4 registry prerequisites including set-wide verification of all three target tags before the first write, independent pull and writer access for all three packages before the first write, authenticated package visibility and anonymous denials on known worker manifests before the set decision, owner and exclusive writer confirmation. It is independent of P2 and P3. Require independent readback. Run the pilot probe with checked P3 inputs even if P2 reports adverse results. Record the ordered redacted pre-write decision for the full set, each operation and readback, or a blocked decision and zero writes. For a read-only success require all R4 checks including authenticated owner package metadata confirming ownership and effective visibility for each package, both workers private and the server private or explicitly approved public. Missing, adverse or inconsistent metadata means no-go even with successful pulls and anonymous denials. For success also verify three existing images and unchanged digests, record zero writes and omit writer-specific evidence.

## I-5 - Decision record

- **Status:** updated handoff pending
- **Estimate:** medium
- **Plan steps:** P5
- **Rubric criteria:** R5
- **Depends on:** none
- **PR:** #45

Deliver docs/issues/tb-uks-preflight/preflight.md with the sanitized operator decision and gate evidence independently, including blockers when earlier steps are incomplete. Require zero exit status for bun --no-env-file scripts/uks/rehearse.ts and deploy/upcloud/check-uks.sh on the pinned source. Require 26 mocked OpenTofu tests including example and production, the additional Starter pilot test, Kustomize preview with 2–3 worker bounds and a total maximum of 3 and the complete bun test scripts/uks scripts/upcloud-scripts.test.ts scripts/render-upcloud-addons.test.ts suite with no failures or skips. Require bun run check:all --bail via the commit hook on the docs candidate. If draft access fails, retain the local no-go, record R5 as incomplete and retry parking once access returns. Missing or failed local gates block both go and ready delivery regardless of hosted CI.
