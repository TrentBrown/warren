# Design - tb-uks-readiness

**Feature:** tb-uks-readiness
**Created:** 2026-12-16
**Interview:** [interview.md](interview.md)

## Problem

The offline UKS rehearsal proves synthetic wiring and models capacity. CI only builds the server for this PR path. The live helpers can publish images, prune unrelated caches and modify a cluster. They are unsuitable for preparing a pilot without side effects. The modeled retry loop does not establish how a real coordinator observes a refusal.

## Intent

Make the last pre-provisioning steps repeatable, reviewable and private. Use the isolated Warren checkout at eb340ad5. Finish with a ready unmerged PR, without provisioning, applying, deploying, pushing images, running a real job or spending on UpCloud.

## Chosen shape

1. Add a separate local image smoke command reusing the three Dockerfiles. Supply a clean tracked build context from a pinned commit. Test the server CLI, workspace-init with disposable local Git data, and the agent tools as non-root containers without runtime network or model access. Use isolated names, remove only test-owned resources, never push, log in or globally prune. Keep builds out of default unit tests. Run on a Docker host and retain evidence.
2. Prepare a private pilot kit outside the checkout from a strict operator JSON profile. Include OpenTofu variables, a UKS child overlay with matching SHA-tagged GHCR images, Git identity and Always pulls, and an operator record for a private state location, network, backup, restore, time and spending limits. Render the overlay against local tracked inputs before reporting success. Refuse overwrites. Do not copy credentials or create real state. Use us-chi1 dev-md, two initial 4 CPU / 8 GB workers, range 2–3, existing project cap three. Only use synthetic values in this workstream.
3. Separate preparation from read-only checks. Validate the kit and verify the required external credential file layout without revealing values. An explicit network option checks the UpCloud account limits and private GHCR pull access for all three exact image manifests through bounded read-only requests. Compare account limits with operator-declared current usage and pilot demand. Label incomplete checks and manual assumptions. Local tests inject synthetic responses. Never expose credentials in reports, commands, repository files or logs. No provider writes, login state or cluster access.
4. Exercise the real coordinator dispatch wrapper and Warren CLI on loopback with synthetic Warren admission responses and an ambiguous outcome. Verify one submission, no spurious success or automatic resubmission, record exactly what survives at the CLI and document how the operator reconciles logical work before retrying. Leave production and the other coordinator's branch alone.
5. Integrate deterministic checks in the UKS workflow. Keep the original offline rehearsal usable. Document what each step actually proves, the remaining manual and live checks, and a future sequence gated on explicit approval.

## Alternatives considered

A live deployment is out of scope. A simulated container build would not catch packaging defects. Hand-editing ignored configuration is prone to tag and capacity drift. Automatic retry depends on durable job identities and is separate work.

## Constraints

Trusted checkout, installed dependencies, Docker host and private local operator directories. No hostile concurrent filesystem writers. Use private paths and fixed service endpoints. Do not send real cloud or registry credentials in tests. Test builds may download public dependencies. Do not call the live helpers, touch unrelated worktrees or change production policy.

## Open risks

Quota limits do not establish available zone capacity or current utilization. The operator must confirm headroom, account, connectivity, pricing and non-overlap. Registry visibility cannot prove a kubelet pull. A local smoke test cannot prove Kubernetes behavior, model access, cost, time to drain or data recovery. Release and provisioning remain separate decisions.

## Changes

Initial design.

The isolated checkout uses its own local GateReeve configuration. Full rigor requires independent planning assessment, the selected pair of complete independent PR reviews, resolution of blocking findings, local verification, hosted checks on the reviewed head and publication of the qualifying summary. Stop at a reviewed, ready, unmerged PR. Marking a draft ready alone is insufficient.
