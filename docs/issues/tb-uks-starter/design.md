# Design - tb-uks-starter

## Problem

The bounded UKS pilot selects a Cloud Native worker with separately priced disk and public IPv4. The module rejects Starter. The existing preflight estimates refer to that older configuration.

## Intent

Adopt STARTER-4xCPU-8GB for the Chicago pilot while preserving compute capacity and scale limits. Deliver an independently reviewed offline change and give the operator a preparation list before private entry. Leave provisioning to a separate decision.

## Chosen shape

- Generate exactly one workers group for us-chi1 and dev-md, minimum and initial two, maximum three. Use the existing private profile and kit generator and its synthetic fixture. Check generated variables and detect an old Cloud Native kit as stale.
- Extend shared OpenTofu plan validation with just this exact Starter identifier. Retain the existing Cloud Native syntax, group and count rules, example and production previews. Assert the pilot contract through the mock provider, reject an unapproved Starter size and check the rendered pilot autoscaler flags. Keep the separate 2–10 rehearsal intact.
- Update operator docs with dated public sources and modeled USD costs including PVCs, started hours, exclusions, comparison assumptions and the bundled Standard disk and IPv4. Explain that the smaller memory option and zero-node group were declined. Require checks of account eligibility, pricing, quota, network and usable node storage before a go. Budget for OS, images, logs, eviction margin, other workloads and effective per-run ephemeral storage. No packing guarantee.
- List operator inputs and read-only token preparation separately from later runtime credentials. Keep inputs private. Preserve the original preflight revision and evidence on draft #45. Require a new kit and a fresh preflight on the merged Starter revision before considering provisioning.

## Alternatives considered

A general Starter pattern admits sizes never evaluated for this pilot. Changing the 2–10 example would conflate separate exercises. A 4 GiB worker leaves little room alongside a run at its 4 GiB memory limit. A zero-node burst group can disrupt autoscaling.

## Constraints

No cloud or registry writes, cluster access, live jobs, state changes, live credential collection, deployment or merge in this code change. Keep the PR unmerged with auto-merge disabled. No new dependencies or changes to application resources, project admission or the existing provider lock.

## Open risks

Mock plans do not prove plan availability, account limits, actual bills, disk headroom or job throughput. Unconfirmed prerequisites remain blockers for the live preflight, independent of acceptance of the software change.

## Changes

Use a separate Warren worktree and topic branch from origin/main at 106dbe9e2b2ed1bd799ae7815dd774a8ab47fce7 for planning, implementation, verification and a separate PR. Leave both the coordinator checkout and the parked #45 worktree and branch untouched.
