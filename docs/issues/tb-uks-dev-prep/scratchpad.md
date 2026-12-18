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

## D6. Sequential storage
- **Question:** Does the synthetic deployment need a multi-writer filesystem?
- **Answer:** The worker and init need one persistent writable origin across attempts. For the manual success case, control needs identical main history. Outcome statistics degrade to unknown when the optional control fetch fails.
- **Answered by:** agent
- **Options:** Require unavailable cross-worker sharing, introduce an out-of-scope service, or constrain the profile to a retained sequential RWO fixture plus a deterministic control seed.
- **Decision:** Use the sequential option only with explicit verification of actual finalize and reap behavior, automatic PRs disabled, and detached receipt verification. The worker keeps sole write access and persistent claims. Other delivery modes stay out of scope.
- **Reversibility:** Relock, drain, preserve matching snapshots and receipts. Reassess before any workflow needing pushed refs on control.
