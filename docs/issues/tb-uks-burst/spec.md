# Specification - tb-uks-burst

**Feature:** tb-uks-burst
**Design:** [design.md](design.md)

## Objective

Demonstrate 10–20 manual jobs waiting in Kubernetes using existing controls. Keep the small subscription pilot unchanged. Deliver an offline report and reusable opt-in configuration in an isolated unmerged PR.

## Definition of Done

The global Definition of Done in the software development workflow applies. Full rigor.

## Failure model

Trusted checkout, Linux tools, locked mock provider and deterministic synthetic inputs only. The standalone command accepts no arguments, or only --mock-plan with the exact mock cluster and one 2–20 workers group on stdin. Refuse invalid argument or mock data, unsafe graph references, expected resource or flag drift and inconsistent simulated outcomes with a nonzero exit and fixed diagnostic without echoing input. The model covers sequential provider snapshots, one init and one agent, default resources and a synthetic 8192 MiB project. No real admission controller, live transport, race guarantee, scheduling prediction, model usage, operator credentials or infrastructure mutations. Unsupported placements and overrides require separate checks before use.

## Acceptance Criteria

- **AC1.** Render a reusable burst configuration only via a synthetic Kustomize rehearsal. Require project, Pending and depth caps 20/25/50, default 4096 MiB memory request and limit, existing isolation, placeholder-free invalid rehearsal images, pull policy, credentials by reference and namespace quota. Preserve the normal 3/20/50 rehearsal, default deployment, pilot 2–3 and 2–10 example. Verify a separate mock plan for one us-chi1 dev-md STARTER-4xCPU-16GB group, initial 2, min 2, max 20. Feed its add-on output to the same check as standalone and verify the actual UpCloud autoscaler group, total max 20 and --scale-down-enabled=true.
- **AC2.** Use Warren’s real K8s provider on an in-memory list/create API, no retries. For 10 and 20 sequential same-project submissions on empty snapshots show the normal cap admitting 3 and refusing the remainder, and the burst settings admitting the full batch into Pending with unique run IDs. Check refusals before creation at the 21st project pod, a lower project override, 25 Pending and 50 nonterminal pods including other projects. Verify the mapped 429 reason and positive retry delay. Demonstrate that only admitted pods contribute to worker demand.
- **AC3.** Validate both generated containers’ requests and limits for ordinary (4 GiB) and heavy (8 GiB via project resources) bursts, including 1 CPU requested, 4 CPU limit, 10 GiB temporary storage and full memory and storage reservations. Check effective pod totals against rendered pods, CPU and memory quotas on an empty namespace. Reject resource drift and quota shortfall. For 10 and 20 ordinary, heavy and half-and-half batches, report modeled initial wait, peak workers, work still waiting at the ceiling and idle target of 2 after modeled completion of the entire batch and assumed successful scale-down (no claim of immediate removal or elapsed time). Use stated per-worker CPU, memory and disk budgets supporting two ordinary or one heavy, excluding mixed co-location. Include a binding three-worker comparison for 20 ordinary jobs. No claimed scheduler execution.
- **AC4.** Provide a deterministic offline CLI and run it in the existing UKS preview including negative tests under the failure model. Document reproduction, assumptions, 2–20 quota and incremental cost exposure, and a no-go for live adoption. Explain snapshot races, project overrides, aggregate and automatic limits, quota rejection, pending and unschedulable work, restart and cancellation uncertainty, fairness and durability limitations and separate model provider authorization. Require explicit account review for eligibility, quotas, headroom, actual rates and approval before adoption. Describe the prerequisites for separately authorized verification of placement, timeouts, restart, cancellation, scale-down and safe credentials. Avoid claims that IP topology or a given session count assures compliance. No new queue, scheduler, auth changes or live actions.

## Rubric

| # | Criterion | Pass | Fail | Evidence |
|---|---|---|---|---|
| R1 | AC1 Isolated profile | Both admission configurations and the independent 2–20 mock plan and render meet AC1. | Drift, broadened default or missing infrastructure proof. | Render assertions, OpenTofu tests and preview. |
| R2 | AC2 Admission | Both batch sizes and all four cap boundaries match AC2 with distinct pre-create refusals. | Miscount, hidden retry, wrong decision or fake admission logic. | Real provider fixture, JSON and tests. |
| R3 | AC3 Capacity | Both containers, three job mixes, quota checks, and limited ceiling meet AC3. | Optimistic fit, missing drift check or conflating requests with placements. | Pod checks, arithmetic tests and JSON. |
| R4 | AC4 Operation | The standalone and integrated offline commands and guide meet AC4. | Unbounded live implication, unexpected input accepted, unverified path or omitted AC4 prerequisite. | Tests, UKS preview, documentation and diff. |

## Changes

Initial criteria for the reviewed design.
