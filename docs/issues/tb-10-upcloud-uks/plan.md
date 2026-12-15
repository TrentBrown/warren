# Plan - tb-10-upcloud-uks

**Feature:** `tb-10-upcloud-uks`
**Spec:** [spec.md](spec.md)
**Design:** [design.md](design.md)
**Interview:** [interview.md](interview.md)
**Created:** 2026-12-15

## Inputs

The validated spec controls scope and evidence. The approved design sets the infrastructure boundary. The interview records the stop before provisioning.

## Strategy

Use one Warren branch based on ea632b2f. Keep cloud infrastructure in a runnable OpenTofu root under `deploy/upcloud/`. Connect its non-secret outputs to Kustomize via a local render command. Reuse the spike add-ons and test the complete handoff with fixtures. Changes stay within deployment tooling, tests, local artifact exclusions and documentation.

## Steps

- **P1.** Pin the official provider and define typed inputs, network, cluster and worker resources. Derive the API filter and group settings. Ignore subsequent node count drift. Add plan-only mock tests for the example, a different subnet, production, multiple groups and invalid values. **Advances:** R1, R2, R3, R5.
- **P2.** Wire the existing add-on manifests to Kustomize. Supply pinned autoscaler RBAC and derive the ID, ranges and ceiling from module outputs. Keep placeholders and gVisor independently selectable. Test actual rendered objects, bad inputs and unchanged application rendering. **Advances:** R3, R4, R5, R6.
- **P3.** Document a credential-free rehearsal and a separate future operator handoff. Verify exclusions and sample outputs in a clean directory. Cover storage retention, node count drift, upgrades and the limits of simulated evidence. **Advances:** R5, R6.

## Verification

Run formatting, provider initialization with backend disabled, validation, mock plan tests and parsed local renders. Exercise the documented example, the existing overlay check and focused Bun tests. Run Warren's full checks on final inputs and retain evidence for the independent assessments. No cloud operations. Live acceptance belongs to a separately authorized pilot.

**Final step:** Evaluate R1 through R6 against the candidate, complete GateReeve's paired review and report results and pending live checks.
