# Decision Scratchpad - tb-uks-dev-prep

**Feature start:** 2026-12-18

Design review confirmed the explicit worker binding and delivery safeguards on the revised design.

## D5. Persistent synthetic origin
- **Question:** Where can independent worker clones coordinate claims and publish receipts?
- **Answer:** The confirmed worker contract requires an absolute local fetch and push path to one persistent, marked bare repository.
- **Answered by:** agent
- **Options:** Keep per-image copies, use an external Git server, or require prebound encrypted shared storage and namespace-scoped admission mutation.
- **Decision:** Supersede D3's baked fixture with one provisioned fixture visible at the same path. Reject missing mutation and keep creation locked until verified. This adds no external endpoint, credential or runtime changes.
- **Reversibility:** Relock, drain and retain the dedicated share and claims. Remove the isolated profile only after recovery and disposal approval.
