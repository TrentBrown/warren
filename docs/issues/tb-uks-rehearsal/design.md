# Design - tb-uks-rehearsal

**Status:** proposed

## Problem

Warren's UpCloud example stops at three nodes. Its default admission policy also stops a single project at three active runs. These independent limits can make a larger burst appear to work in a node-only estimate while the coordinator receives rejections. The operator needs evidence about deployment wiring and backpressure before incurring cloud cost.

## Intent

Provide one repeatable offline exercise from the repository root. A developer can see what happens to 10 and 20 simultaneous logical jobs, what settings would need adjustment, which checks fail and what remains to prove live. Use the isolated branch based on Warren main after #41 and #42. Preserve current local and Kubernetes dispatch behavior.

## Chosen shape

- Change the development example to two initial workers and range 2–10. Check the mock provider output in the existing UKS preview. Feed the simulated example's add-on output into the same rehearsal used independently with a fixed matching fixture. The standalone command needs preinstalled dependencies and kubectl only. The existing OpenTofu preview may download the locked provider during setup.
- Render a committed rehearsal overlay based on the real UpCloud overlay with synthetic, version-tagged Warren, agent and init images, test Git identity and run image pull policy Always. Render the autoscaler through the existing renderer. Use kubectl kustomize locally, no live overlay, kubeconfig, real credentials, Docker, networking, workloads or state. Treat tracked repository files and tools as trusted. Restrict child environments. Do not output manifests or secret contents.
- Check the rendered autoscaler bounds and cluster reference, application images, identity, namespaces, Kubernetes runtime and callback Service, Postgres and storage, pull and credential references, restricted run shape, quota and admission caps. Use Warren's own pod builder with synthetic inputs. Check expected external dependencies by name, not existence. Refuse unresolved placeholders, public Services, Ingress or embedded Secret objects. Reject malformed or inconsistent evidence with a nonzero exit.
- Drive the real Kubernetes admission path against a synthetic pod snapshot, and use Warren's error mapper for capacity refusals. Exercise the default 3 and the validated project override of 20 against both burst sizes. Use logical time. Retain refused work, respect Retry-After on typed 429, bound retries and fail closed on ambiguous errors. Admit each logical job once at most. Model pending slots, node additions, completion, draining and return to the floor. Derive the peak from admitted demand, two modeled run slots per worker and the rendered bounds. Test saturation with no progress and mixed project/cluster limits. Report assumptions, counts, peak workers, retry timing and non-live limitations.
- Wire the rehearsal to UKS preview CI and focused Bun tests. Document safe recovery gates and a later live sequence from one run through doctor, steering and bounded bursts. Use existing operator conventions. No live actions.

## Alternatives considered

A live test would exceed authority. A separate policy implementation could drift from Warren. Changing all projects to allow twenty concurrent agents could exhaust subscription capacity. The override stays in test data. The synthetic coordinator retries observed admission refusals only, without implying automatic production retry or idempotent HTTP requests.

## Constraints

The default rehearsal runs locally after dependency setup. OpenTofu mock plan verification is separate from the standalone disconnected path. No provision, cluster API, agent execution, secret loading, push of images or real dispatch. Stay out of the separate coordinator CLI work. Keep evidence and operator output free of credentials.

## Open risks

The model serializes admission snapshots and represents node and job progress with discrete events. It cannot prove scheduler packing, node start times, cold image pulls, registry authentication, enforcement, model quotas, cost, or successful backup recovery. A future real run requires explicit authorization. A refused real dispatch can still leave a failed run record. The fake coordinator does not prove durable production retry handling.

## Changes

Initial design.
