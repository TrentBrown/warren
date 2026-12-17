# Can Kubernetes hold a burst of Warren jobs?

**Yes, within the tested assumptions. Keep the live pilot unchanged.** With
the normal UpCloud settings, Warren creates three pods from 20 sequential
submissions on one project and refuses the other 17. Increasing the worker
ceiling alone cannot change that. With the experimental configuration, all
20 reach the in-memory Kubernetes API on their first attempt. They can then
wait as Pending pods. No separate Warren queue or scheduling loop is needed
for this case.

## Reproduce offline

Use the [local preview prerequisites](../deploy/upcloud/README.md#preview-locally)
and installed dependencies. Run from the repository root.

```sh
bun --no-env-file scripts/uks/burst.ts
deploy/upcloud/check-uks.sh
```

The first command uses fixed fixtures. The second runs locked OpenTofu
mock plans and pipes the burst plan's add-on output to the same command
with `--mock-plan`. Only the synthetic cluster ID and one workers group
with bounds 2–20 are accepted in that mode. A failed check exits nonzero.
Use unique keys and plain integer worker counts. Decimal and exponent forms fail validation.
The normal [2–10 example](uks-rehearsal.md) and [2–3 pilot](uks-readiness.md)
remain separate. Never apply the [synthetic overlay](../deploy/k8s/overlays/upcloud-burst-rehearsal/kustomization.yaml).
It uses invalid registry names. No secrets, provider account, kubeconfig,
running services or agents are needed.

## What changes in the rehearsal?

The [optional component](../deploy/k8s/components/upcloud-burst/kustomization.yaml)
changes four server settings. Only the burst rehearsal includes it.

| Setting | Subscription pilot | Burst rehearsal |
|---|---:|---:|
| Active pods per project | 3 | 20 |
| Pending pods across projects | 20 | 25 |
| Total nonterminal run pods | 50 | 50 |
| Default memory request / limit | 2 / 4 GiB | 4 / 4 GiB |
| Workers, configured separately | 2–3 | 2–20 |

Both limits on active pods count Pending work. A project with a positive
override replaces the server's project cap. A project resource override
can also undo a reservation. These settings cover manual work.

[Automatic dispatch](design/automatic-run-admission.md) has an earlier gate.
By default each Warren instance allows one queued or running automatic job
(`WARREN_AUTOMATIC_MAX_CONCURRENT_RUNS=1`). Cron, scheduled seeds, the CI
fixer and plan-run coordination share that allowance. An optional
`WARREN_AUTOMATIC_RUN_WINDOW` restricts automatic dispatch and provider retries
to a time window. Outside that window or without a free slot, due scheduler
work waits for a later tick before it can reach pod admission. Manual jobs
do not consume the automatic allowance. The experiment leaves both controls
unchanged. The manual results do not predict an automated workflow's pace.

The 25 Pending cap allows five other Pending pods before a batch of 20
would exceed it. These are snapshots, with no atomic guarantee for racing
submissions. The namespace quota remains a separate Kubernetes check.

The rehearsal checks Warren's provider with an in-memory list and create
API. Each creation immediately appears as Pending to the next request.
The normal setting admits three of ten and three of twenty. It refuses
seven and seventeen respectively. The burst setting admits both full
batches from an empty snapshot. The boundary field `presentWhenRefused` counts pods
already present against the relevant limit. For example, 20 active project
pods cause refusal of submission 21. Other cases use a project override
of two, 25 Pending or 50 total.
A confirmed pre-create HTTP 429 leaves no pod for the autoscaler. The
[namespace quota](https://kubernetes.io/docs/concepts/policy/resource-quotas/)
can independently reject a write. Neither refusal is queued. See
[dispatch recovery](uks-readiness.md#handle-dispatch-outcomes) before
resubmitting. A timeout can hide a successful write.

## What the capacity figures mean

These are **illustrative packing estimates**, with every job admitted and
no completions during scale-up. The calculation fills ordinary jobs first
to show the smallest initial wait under these assumptions. The mixed cases
use two synthetic projects. Actual scheduling order and time are unknown.

| Ordinary jobs | 8 GiB jobs | Waiting after filling two workers | Workers for the full burst |
|---:|---:|---:|---:|
| 10 | 0 | 6 | 5 |
| 0 | 10 | 8 | 10 |
| 5 | 5 | 6 | 8 |
| 20 | 0 | 16 | 10 |
| 0 | 20 | 18 | 20 |
| 10 | 10 | 16 | 15 |

All six cases fit the modeled maximum. With burst admission but a ceiling
of three workers, 14 of 20 ordinary jobs would still have to wait for
completions. The idle target of two assumes the entire batch completes
and scale-down succeeds. It says nothing about the time needed to drain.
Pending can also mean startup or an impossible placement. [UpCloud warns](https://upcloud.com/docs/guides/scale-managed-kubernetes-cluster/)
that a permanently unschedulable pod can cause repeated growth and block
scale-down. Keep an explicit ceiling and investigate prolonged waits.

The [Kubernetes scheduler](https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/)
uses requests. In these fixtures the sequential workspace initializer and
agent have matching requests and limits for memory and ephemeral storage.
Each requests one CPU with a four-CPU limit. Count each pair once. Check
the actual generated quantities against the empty namespace's quota of 50
pods, 100 requested and 200 limited CPU cores, and 200 GiB each of requested
and limited memory. Twenty large jobs need 160 GiB of that memory budget.

Use the 4-core 16 GiB Starter shape and conservatively apply the busy
worker assumptions to every node. Allow 500m CPU and 1 GiB RAM for the
system, and 600m CPU requests and 3,372 MiB memory peaks for the three
services. That leaves 2,900m and 11,988 MiB. Assume 24 GiB of the 50 GiB
disk is available for job storage after other use. Each job reserves
10 GiB. Two ordinary jobs fit, or one large job. A mix needs 12,288 MiB,
300 MiB over this budget. CPU peaks may contend. These calculations
do not impose node reservations or enforce placement in a real cluster.

## What would have to be true before live use?

**No-go.** This rehearsal gives no live approval. Dropping the optional
component leaves the original settings. Do not reuse the small pilot's
quota result or apply its checklist unchanged to a larger group.

1. Obtain separate approval for the account, model access and spending.
   Confirm Chicago eligibility, capacity and spare quota across all zones.
   At 20 workers allow 80 cores, 327,680 MiB RAM, 20 public IPv4s, 1,000 GiB
   Standard, 15 GiB of application claims in the verified tier, a cluster,
   a network and a router. Add replacement and retention headroom. At
   [public pricing](https://upcloud.com/global/pricing/) on 17 December 2026,
   18 extra workers at $32 each divided by 672 hours add about **$0.86**
   for one started hour each. Twenty workers continuously cost $640 per
   month before application storage, taxes, backups, model usage and other
   extras. Recheck rates and stop limits. The maximum is no spending cap.
2. Verify the authorized credential flow, individual account scope and
   workload limits with each model provider. The subscription pilot uses
   Claude Code. Check [Claude Code authentication](https://code.claude.com/docs/en/authentication)
   and [hosted-use conditions](https://code.claude.com/docs/en/legal-and-compliance).
   For programmatic Codex use follow [OpenAI's automation guidance](https://developers.openai.com/codex/auth/).
   A single egress IP or a particular number of sessions gives no assurance
   of compliance. Do not share a personal login across users. Keep provider
   limits independent of worker capacity. The example changes no auth.
3. Review each project's effective overrides and worst permitted combinations
   across projects. Verify available CPU, memory and disk after other pods,
   OS, kubelet, image updates, logs and eviction margin. Require enforceable
   reservations and placement before dispatch. Check two workers, growth,
   degraded operation and drain. Recheck the release-specific image, network,
   backup, recovery, timing and cleanup prerequisites in the pilot guide.
4. Only with separate live authority, start small. Compare submitted IDs to
   pods and run history. Observe Pending reasons, real scale-up, resource
   pressure and model limits. Cancel a waiting job and confirm its pod is
   gone. Restart Warren during a wait, reconcile accepted work and check for
   loss or duplicates. Test timeouts and competing projects. Observe drain,
   return to the minimum and actual charges. Kubernetes Pending alone
   promises neither fair order nor durable recovery of deleted work.
