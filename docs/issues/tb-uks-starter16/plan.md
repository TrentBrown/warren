# Plan - tb-uks-starter16

**Feature:** tb-uks-starter16
**Created:** 2026-12-17
**Spec:** [spec.md](spec.md)
**Design:** [design.md](design.md)
**Interview:** [interview.md](interview.md)

## Strategy

Keep the 16 GiB change in one isolated feature branch from 78a14053. First demonstrate that the old implementation fails the changed expectations. Test only with mock resources, synthetic values and local renders.

## Steps

- **P1.** Generate the new worker definition. Assert fresh kit shape and stale kit behavior for old Starter, Cloud Native, changed maximum and both companion files. Check private handling and zero calls on failure. **Advances:** R1.
- **P2.** Narrow module validation to the new exact Starter value alongside Cloud Native. Ensure invalid-count tests use an accepted plan. Cover rejected old, smaller, malformed and suffixed sizes. Exercise generated pilot plans, controls, example plans and autoscaler rendering with the locked mock provider. **Advances:** R2.
- **P3.** Use the same sizing definition to compute headroom. Update fixture totals for positive usage. Exercise exact limits, each one-unit deficit, old spare memory and malformed account responses. Verify the quota stage, redaction and no registry request on failure. **Advances:** R3.
- **P4.** Update both deployment guides and the migration warning. Check two- and three-node monthly USD estimates, marginal hourly pricing, unenforced illustrative burst targets, manual storage tiers, operator verification, placement risks and the live stop. Leave draft #45 and previous evidence alone. **Advances:** R4.

## Verification

Require focused Bun tests with kubectl, deploy/upcloud/check-uks.sh, the standalone rehearsal, repository pre-commit gate, independent paired review, hosted CI and the UKS preview. Keep auto-merge off. No provider account calls, infrastructure or registry writes, real credentials, deployments, jobs or merge.
