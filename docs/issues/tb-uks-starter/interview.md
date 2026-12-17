# Interview - tb-uks-starter

**Feature start:** 2026-12-17
**Status:** complete

## 1. Scope

- **Question:** Which workers should change?
- **Answer:** Switch only the bounded Chicago pilot to one STARTER-4xCPU-8GB group, starting at two with minimum two and maximum three. Retain dev-md and us-chi1.
- **Answered by:** agent
- **Options:** Change the pilot alone, change every example or add a second burst group.
- **Decision:** Preserve the agreed CPU and memory and the separate Cloud Native rehearsal. An empty group risks stalling scaling.
- **Reversibility:** Revert the pilot choice and prepare a fresh kit before deployment.

## 2. Validation

- **Question:** How much of the Starter catalog should the shared module admit?
- **Answer:** Add only the requested exact plan alongside the existing Cloud Native syntax.
- **Answered by:** agent
- **Options:** One explicit SKU or a pattern accepting unreviewed Starter sizes.
- **Decision:** Keep the smallest expansion and preserve positive integer bounds.
- **Reversibility:** Review additional sizes explicitly later.

## 3. Evidence

- **Question:** What can this change demonstrate before provisioning?
- **Answer:** Prove generated configuration, mock plans and rendered autoscaler bounds. Document costs and the evidence still required for a real pilot.
- **Answered by:** agent
- **Options:** Review the change independently or rewrite the historical preflight on PR #45.
- **Decision:** Keep #45 parked against its original revision. Require a fresh kit and preflight against the eventual merged revision. Give credential preparation guidance before requesting private inputs.
- **Reversibility:** Recalculate with confirmed billing and disk evidence, then request a separate deployment decision.
