# Plan - tb-uks-burst

**Feature:** tb-uks-burst
**Created:** 2026-12-17
**Spec:** [spec.md](spec.md)
**Design:** [design.md](design.md)
**Interview:** [interview.md](interview.md)

## Strategy

Work from a9a3e238 in isolation. Reuse the operator-independent UKS harness in scripts/uks. Extend configuration and measurement only. Preserve the live template, pilot generator, dispatch logic and credential model. Use an isolated example with no real network or model actions.

## Steps

- **P1.** Add a separate Kustomize burst patch to the synthetic graph and inspect both admission profiles without relaxing the original contract. Exercise the independent Chicago group via an additional OpenTofu mock case. Check the rendered add-ons and reject drift. **Advances:** R1.
- **P2.** Use the provider snapshot with project resources and the real error mapping. Test serial batches plus competing pressure, project and global refusals with no automatic resubmission. **Advances:** R2.
- **P3.** Verify both containers and namespace quota. Derive bounded illustrative demand for ordinary, 8 GiB and mixed jobs from effective resources. Exercise a constrained ceiling and negative cases. **Advances:** R3.
- **P4.** Integrate a standalone CLI and pipe the mock output into it in check-uks.sh. Check bad arguments, plan and graph, synthetic identifiers, offline diagnostics, and document the AC4 admission, durability and fairness limits, account review, provider clearance and live verification prerequisites. **Advances:** R4.

## Verification

Use focused Bun tests, standalone rendered examples, locked mock preview and the repository commit hook. Compare existing pilot and example checks. Require independent review and hosted CI before ready delivery. No provisioning or merge.
