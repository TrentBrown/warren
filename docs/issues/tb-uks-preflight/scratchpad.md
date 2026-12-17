# Decision Scratchpad - tb-uks-preflight

**Feature start:** 2026-12-16

## 1. Price assumptions

- **Answered by:** agent
- **Options:** Quote compute alone or include conditional storage and address costs.
- **Decision:** Show the earlier worker disk size at two current storage rates, with a separate IPv4 allowance. The merged module leaves the disk settings implicit. Treat both totals as examples.
- **Reversibility:** Reprice using current account rates and confirmed disk specifications before a pilot.

## 2. Incomplete live inputs

- **Answered by:** agent
- **Options:** Guess operator settings or leave unavailable fields unset and verify that the draft is rejected.
- **Decision:** Use a private, intentionally incomplete draft. Record the local observations independently. Leave credentials, addresses, private inventory and operator files out of Git.
- **Reversibility:** Stage new inputs after confirming private storage and ownership. Repeat verification immediately before seeking approval.

## 3. Registry safety

- **Answered by:** agent
- **Options:** Publish as each image is checked or evaluate the full set first.
- **Decision:** Require exclusive control, independent pull access and classification of the entire set before a write. Do not infer that a tag is available from an anonymous denial.
- **Reversibility:** Resolve gaps in package ownership or access before repeating the checks. Never replace or delete a tag during preflight.

## 4. Starter revision and capacity

- **Answered by:** agent
- **Options:** Reuse the earlier Cloud Native profile or recheck the exact merged Starter revision.
- **Decision:** Retain the old report separately and use a new private draft. Count the bundled disk and IPv4 once. Treat visible account quota as partial evidence. Require verified scheduling and physical headroom for worst permitted co-location.
- **Reversibility:** Recheck at the actual concurrency, account rates, image set and zone availability before a provisioning decision.

## 5. Missing image tags

- **Answered by:** agent
- **Options:** Treat a 404 as permission to push or verify publication preconditions as a set.
- **Decision:** Stop with zero registry writes. Package reads and verified visibility do not establish a writer window or immutable release evidence.
- **Reversibility:** Repeat all checks under confirmed exclusive control if publication is authorized and the required access is available.
