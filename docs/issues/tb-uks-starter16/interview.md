# Interview - tb-uks-starter16

**Feature start:** 2026-12-17
**Status:** complete

## 1. Which pilot and delivery scope?

- **Question:** Which worker class should the Chicago pilot use?
- **Answer:** Adopt the 4-core 16 GiB Starter pilot offline.
- **Answered by:** human
- **Decision:** Trent selected the separate unmerged PR with updated quota checks and offline tests, under full rigor and goal autonomy. Preserve draft #45 and stop before provisioning or spending.

## 2. How narrow should plan validation be?

- **Question:** Retain the old Starter size, accept the whole family or replace the exact allowed size?
- **Answer:** Replace the exact Starter identifier. Preserve Cloud Native support and the separate rehearsal. Keep one workers group at 2–3.
- **Answered by:** agent
- **Decision:** The 8 GiB size cannot accommodate Warren’s own 8 GiB request alongside system overhead. An obsolete kit must fail closed. Document the incompatibility for direct module users.
- **Reversibility:** Revert the pilot change before any deployment and prepare fresh files from the selected release.

## 3. What evidence should clear the quota check?

- **Question:** Extend the account input format for disk or preserve the existing split between automated and operator checks?
- **Answer:** Raise the automatic memory threshold for three workers. Keep storage checks explicit and mandatory in the operator procedure, including both storage tiers and node headroom.
- **Answered by:** agent
- **Decision:** The existing profile has no per-tier storage usage. A generic storage figure cannot establish tier headroom. Unknown usage, limits or placement still block a go. Queueing and placement enforcement need separate work.
- **Reversibility:** A later change can add a validated tier-aware input and probe after verifying the account contract.
