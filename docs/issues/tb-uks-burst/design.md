# Design - tb-uks-burst

## Problem

An operator wants to submit 10–20 independent jobs without managing a fleet or adding a queue. The UpCloud configuration refuses a fourth same-project pod at a fresh snapshot. The original rehearsal retries refusals in waves and assumes two slots per worker. Neither an increased autoscaler maximum alone nor cheaper nodes resolve that mismatch. Memory requests below peaks can also hide contention from Kubernetes.

## Intent

Demonstrate a simpler, bounded Kubernetes-native approach using existing Warren controls. Provide an opt-in configuration and a repeatable offline assessment. Keep #45 parked, subscription defaults unchanged, and deliver a separate unmerged PR. The objective is a tested configuration decision, with no new runtime queue or placement service.

## Chosen shape

- Add a reusable Kustomize configuration for burst admission, included only in a synthetic rehearsal with unusable images. Set the server project cap to 20, Pending cap to 25 for some cross-project headroom, total depth 50 and default memory request and limit to 4096 MiB. Preserve the run namespace quota, disk defaults, identity and isolation. Keep the normal 3/20/50 configuration, pilot generator, 2–3 checks and separate 2–10 example intact. No auth changes.
- Exercise a separate mocked Chicago Starter 4-core 16 GiB node group with two initial workers and range 2–20. Use the existing OpenTofu module and locked mock provider. Check real rendered autoscaler flags and actual default and burst applications using the restricted local Kustomize graph. Integrate the check in the existing offline preview and provide a standalone synthetic command. No arbitrary input or operator files.
- Submit synthetic single-project batches of 10 and 20 through the existing Kubernetes provider with an in-memory API. Measure pods created and refused in serial snapshots, without retry. Test lower overrides, competing Pending pods, total depth, and namespace quota headroom. Distinguish app admission, API quota and scheduler boundaries. A refusal cannot drive scale-up. No claim of race-proof bounds.
- Read CPU, memory and ephemeral requests and limits from actual init and agent specs. Validate ordinary, Warren-sized 8 GiB and mixed batches. Reject unsupported or under-reserved inputs in the rehearsal. Use a conservative illustrative per-node budget that allows two ordinary jobs or one large one, reserving service/system resources and disk space on each worker. Compare busy-node initial capacity, additional demand, a binding ceiling, workload drain and remaining backlog. State assumptions and limitations. This is a calculation, not a replacement scheduler or evidence of observed scale.
- Document operator choices and a no-go for live changes. Distinguish infrastructure capacity from provider entitlements, queue fairness and durability. Include quota and cost implications, a separate account and provider approval gate and the conditions for a later live test. No reliance on IP topology or a purported safe session threshold.

## Alternatives considered

Unbounded scaling exposes the owner to runaway cost and cannot admit work already refused. A second persistent queue adds delivery and reconciliation semantics before the need is established. Retain those as future questions. Raising live subscription concurrency now risks unreviewed resource use.

## Constraints

No live API, model dispatch, registry writes, provisioning, transfer, spending, release merge or changes to operator profiles or credentials. Keep offline output free of private values. Preserve project override semantics and existing trigger policies. Test with synthetic data. Preserve the other coordination checkout.

## Open risks

The real cluster may have less allocatable capacity. Kubernetes schedules on requests. Overrides, packing order and separate projects can break assumptions. Require testing real placement, eligibility, quotas, timeouts, cancellation, scale-down, restart and safe credential handling under separate authority before any adoption.
