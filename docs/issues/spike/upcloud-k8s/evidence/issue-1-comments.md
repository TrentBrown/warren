# Issue TrentBrown/warren#1 comments, captured 2026-12-03T01:06:31Z

Verbatim bodies of every comment on issue #1 (milestones, final report, follow-ups, measurement addendum) so the review can read them without GitHub access.


<!-- comment https://github.com/TrentBrown/warren/issues/1#issuecomment-7355434218 by TrentBrown at 2026-12-02T18:58:32Z -->

## Milestone: design approved, scope changed (no cloud resources yet)

The design interview changed one core assumption in this issue. **Runs will use Trent's own Claude subscription, not an Anthropic Console API key.** Trent's position: Kubernetes isn't worth adopting at API prices.

### What changes

| Area | Issue as written | Re-scoped |
|---|---|---|
| Model credential | Anthropic Console API key | `claude setup-token` token (`CLAUDE_CODE_OAUTH_TOKEN`). No API key anywhere in the cluster |
| Harness | claude-code | Unmodified official `claude` CLI only. Client identifiers and telemetry untouched |
| Real runs | E2E + latency + 10–20 run bursts | About 5–8 real runs, at most 3 concurrent (Warren project concurrency cap), throwaway repo only |
| Packing density / scale-down | Real run bursts | Synthetic pods with the same requests, limits, labels and securityContext as run pods, no model calls. Pass 1 at 1 CPU / 2 GiB requests, pass 2 at 250m / 1 GiB requests with 4 CPU / 4 GiB limits, up to 20 pods |
| Cost estimates | 10 concurrent; 300 runs/day with peaks of 30 | Capped scenario (1 idle node, bursts to 2 nodes at ≤3 concurrent) plus a single-VM comparison. The original scenarios become a footnote |
| Code change | none | Warren's k8s pod builder (`src/runtime/k8s/pod-env.ts`) doesn't forward `CLAUDE_CODE_OAUTH_TOKEN` today. Add an optional Secret ref, with tests |

### Why the subscription path is the sanctioned one, and where its limits are

Research done 2026-12-02 from vendor docs, staff statements and public issue reports:

- **Sanctioned.** Anthropic documents `claude setup-token` "for CI pipelines and scripts". Its own GitHub Action accepts `claude_code_oauth_token`. Anthropic staff endorsed personal headless `claude -p` use on subscriptions in Feb and Apr 2026.
- **What enforcement has targeted.** Third-party harnesses posing as Claude Code, account sharing and resale, and abuse-classifier false positives. I found no confirmed ban for the unmodified CLI used on one's own work.
- **Grey area: volume and concurrency.** Subscription limits "assume ordinary, individual usage". This is why the spike caps concurrency and why the recommendation will compare UKS with a single VM for a capped, subscription-driven Warren, not for elastic bursts.
- **Codex/OpenAI stays out of scope.** OpenAI's docs say not to share one ChatGPT `auth.json` across concurrent jobs or machines.

### Other design decisions

- **Cluster.** `us-sjo1`, Development control plane, one node group of `CLOUDNATIVE-4xCPU-8GB` autoscaling 1–3. The autoscaler is UpCloud's, installed by us: UKS has no managed autoscaler. The API is IP-restricted.
- **Images.** Built on upcloud-1 and published as public images on `ghcr.io/trentbrown/*`.
- **Warren deployment.** Runs inside the cluster through a new placeholder-only `deploy/k8s/overlays/upcloud` overlay. Real values stay in a gitignored `upcloud-live` overlay.
- **Console access.** Through the Tailscale Kubernetes operator, with `kubectl port-forward` as the fallback. No public ingress, no LoadBalancer Service.
- **NetworkPolicy is a hard requirement.** If the CNI (Cilium) doesn't enforce it, the recommendation is "do not adopt".
- **gVisor is nice-to-have**, with a time limit of about 2 hours.
- **Teardown.** Everything is torn down at the end, and the spend is recorded.

No UpCloud resources exist yet. Each billed step needs Trent's explicit go-ahead first.



<!-- comment https://github.com/TrentBrown/warren/issues/1#issuecomment-7355862862 by TrentBrown at 2026-12-02T19:15:10Z -->

## Milestone: local work done, waiting on the go-ahead for billed resources

Draft PR: #2

| Step | State | Evidence |
|---|---|---|
| P1: `CLAUDE_CODE_OAUTH_TOKEN` forwarded to k8s run pods | Done | Optional `secretKeyRef` from `warren-anthropic-key` / `oauth-token`. Tests pass: 556 k8s tests, plus new event-scrub tests |
| P2: placeholder-only `deploy/k8s/overlays/upcloud` | Done | `kubectl kustomize` renders 0 Secret / 0 Ingress / 0 LoadBalancer objects, Postgres without the GKE backup layer, concurrency cap 3, OAuth ref, no `ANTHROPIC_API_KEY` |
| P3: images | Building on upcloud-1 at the branch commit | GHCR push needs a `write:packages` token |
| P4: private test repo | Created | Repo-scoped token pending |
| P5 onwards: cluster | **Not created** | Waiting for Trent's go-ahead on commands and cost |

Gates: the repo's 12-gate `check:all` passed on every commit.

No UpCloud resources exist yet. UpCloud spend so far: **$0**.



<!-- comment https://github.com/TrentBrown/warren/issues/1#issuecomment-7357290700 by TrentBrown at 2026-12-02T20:09:05Z -->

## Milestone: cluster up, end-to-end run done, isolation checked

### Cluster (P5)

| Fact | Value |
|---|---|
| Cluster | UKS `dev-md`, Kubernetes v1.36.4, `us-sjo1`. Creation took 12m43s until `upctl --wait=all` returned |
| Nodes | `CLOUDNATIVE-4xCPU-8GB`: Debian 13, kernel 6.12, containerd 2.4.2. Allocatable 4 CPU / 7.6 GiB |
| Kubeconfig auth | Client certificate and key. The API endpoint is restricted to upcloud-1's IP |
| CNI | Cilium 1.18.6 (tunnel/vxlan, kube-proxy replacement), with `enable-k8s-networkpolicy=true`. Hubble is on |
| Storage | Default class is `upcloud-block-storage-maxiops`. All four classes use `Retain` and `Immediate` binding. The CSI driver is block-only, so there is **no RWX** |
| RuntimeClass | None installed |
| Autoscaler | Installed by us: UpCloud's cluster-autoscaler `v1.29.5`, the newest published image. It found the `workers` group (1–3). The first resize returned HTTP 500 from UpCloud, and the retry 5 minutes later succeeded |
| Effective node floor | **2 nodes**. UKS's managed cilium-operator and coredns run 2 replicas, and cilium-operator has required anti-affinity, so a 1-node cluster scales itself to 2 |

### End-to-end run (P8): passed

| | |
|---|---|
| Run | `claude-code`, trivial edit on the throwaway repo. State `succeeded` |
| Auth | Claude Code init reported `apiKeySource: "none"`, which means the subscription OAuth token. A subscription `rate_limit_event` (seven-day window) reported `allowed` |
| Lifecycle | Pod started, 24 events streamed, finalize ran. Branch `warren/run_…` was pushed, a PR opened on the test repo, then the pod and its seed ConfigMap were reaped |
| Cost basis | `subscription_estimate`. The estimated cost was $0.087, and nothing was billed to an API key |
| Dispatch → first event | 54.2 s on a node that had never pulled the images. The init image pull took 16.0 s and the agent image pull 33.4 s |

Finding: Warren recorded the requested model `claude-sonnet-5-5`, but the claude-code adapter passes no `--model` flag (only the pi adapter does). The pinned CLI therefore ran its default model. This bug exists independently of this spike, so it's a follow-up rather than part of this work.

### Isolation, checked from inside a real run pod (P9)

| Check | Result |
|---|---|
| Non-root | Entrypoint runs as uid 1000. The `claude` agent process runs as uid **1001** with `NoNewPrivs=1`, `CapEff=0` and a seccomp filter. The pod uses the `RuntimeDefault` seccomp profile |
| Privilege escalation | The agent *process* cannot escalate (no_new_privs). The container sets `allowPrivilegeEscalation: true` on purpose, for the uid-split entrypoint (warren-cb93) |
| ServiceAccount token | Not mounted |
| Metadata endpoint `169.254.169.254` | **Blocked** from the run pod. An unlabelled control pod gets **HTTP 200**, so the policy is what protects it |
| Peer run pod, Postgres, node kubelet | **Blocked**. On GKE the kubelet was an accepted gap; here it is closed because the node IP falls in RFC 1918 space |
| DNS, Warren callback Service, GitHub, Anthropic, npm | Allowed |
| Callback token | Works only on its own run's routes: 200 on the run's inbox, 403 on `/runs`. After the run ended it returned **401** "run-scoped token is no longer valid (run terminal)" |
| Docker | No socket and no CLI in the pod. No test run needed Docker |

**NetworkPolicy enforcement is verified**, so the hard requirement (D2) is met.

UpCloud spend so far: the account credit balance is being tracked and will be reported with the teardown.



<!-- comment https://github.com/TrentBrown/warren/issues/1#issuecomment-7359832910 by TrentBrown at 2026-12-02T21:49:28Z -->

## Milestone: UKS scale-up failed; run parked (spend $0.28)

| Measurement | Result |
|---|---|
| Dispatch → first event, first pulls on a new node | **54.2 s**: init image pull 16.0 s, agent image pull 33.4 s |
| Dispatch → first event, warm node with images cached | **4.3 s** and **5.4 s** |
| Cold node via the autoscaler | **Not measurable.** No added node ever joined (details below) |
| Placeholder pods, density, scale-down | **Blocked** for the same reason |

### What failed

**Cluster #1** was created with the API restricted to upcloud-1's IP.

- The autoscaler's first resize returned HTTP 500 from UpCloud. The retry 5 minutes later created the server.
- That node's `kubeadm join` failed: UpCloud's private API load balancer (`lb-<id>-2:6443`) closed the TLS handshake right after ClientHello. The original node, on the same subnet, got HTTP 200 from the same endpoint.
- Widening the filter (UpCloud's sjo1 /22s, then the cluster subnet, then `0.0.0.0/0`) didn't help.
- A manually added third node, provisioned after the filter was fully open, failed the same way.
- The UpCloud autoscaler (`v1.29.5`, the newest image) then blocked its whole loop waiting on the node group's `scaling-up` state.

**Cluster #2** was created with no IP filter and the same plan.

- UKS reported it `running`, but the node group stayed `scaling-up`.
- The public API load balancer never completed a TLS handshake over the 53 minutes I watched; kubectl saw EOF every time.
- status.upcloud.com listed no us-sjo1 incident; the only maintenance was in DE-FRA1.

Both clusters and their retained PVC volumes are deleted. Only the free private network remains.

### Isolation (verified earlier on cluster #1, unchanged)

NetworkPolicy enforcement, non-root execution, no-new-privs for the agent, the missing ServiceAccount token, and callback-token revocation are all verified. The table is in the earlier comment.

### Next

The run is parked. Trent decides between three options:
- retry us-sjo1 later
- switch to us-chi1 or us-nyc1
- finish the spike with partial results

These failures already count against adopting UKS: a managed cluster that can't add a node can't do elastic compute.



<!-- comment https://github.com/TrentBrown/warren/issues/1#issuecomment-7363267095 by TrentBrown at 2026-12-03T00:30:21Z -->

## Final report: Warren k8s runtime on UpCloud Managed Kubernetes

**Recommendation: don't adopt UKS for now. Keep Warren on a single VM (Playpen's local runtime). If Warren later moves to Kubernetes, put the console in the cluster (option a).**

Everything was torn down. The spike's UpCloud spend was **$0.57**.

### What was tested

- Three UKS `dev-md` clusters on Kubernetes 1.36.4, with `CLOUDNATIVE-4xCPU-8GB` nodes. Cluster #1 was in us-sjo1; cluster #2 in us-sjo1 never became usable; cluster #3 was in us-chi1.
- Warren and Postgres ran in the cluster, built from this branch.
- Runs authenticated with Trent's **Claude subscription token**: `apiKeySource: none`, cost basis `subscription_estimate`, and no API key anywhere. That took one small code change, in PR #2.
- 8 real `claude-code` runs, all on the throwaway repo, at most 3 at a time. Packing and density were measured with synthetic pods that made no model calls.

### Measurements

| Metric | Result |
|---|---|
| Dispatch → agent start, warm node | 4.3 s, 5.4 s (4.4 s under gVisor) |
| Dispatch → agent start, first image pull on a node | 54.2 s (init image 16.0 s + agent image 33.4 s) |
| Dispatch → agent start, cold node from the autoscaler | **181.3 s, 160.4 s** |
| Dispatch → agent start, with placeholder pods | **3.9 s, 3.0 s** |
| Autoscaler resize → node Ready | 91 s, 98 s, 126 s |
| Empty node → removed | about 10 min (the upstream default); 15m20s from the last run ending |
| Pods per node at the default 1 CPU / 2 GiB request | 2–3. Of 20 pods, 8 ran and 12 stayed Pending at the 3-node maximum |
| Pods per node at 250m / 1 GiB | 5–7. Of 20 pods, 19 ran; nodes at 39–53% CPU and 65–76% memory |
| CPU throttling | none (`nr_throttled=0`) |
| OOM | A memory spike at 1 GiB requests caused a **node-level OOM**. The kernel killed 2 workload pods **plus cilium-operator and the konnectivity agent**. Both restarted once and recovered |

The synthetic load assumed 700 MiB and 0.3 CPU per run. That profile is an assumption, not a measurement.

### Isolation

| Check | Result |
|---|---|
| NetworkPolicy (hard requirement, D2) | **Enforced.** The metadata endpoint is blocked (an unlabelled pod gets 200), and so are peer pods, Postgres and the node kubelet. DNS, the callback Service, GitHub, Anthropic and npm are allowed |
| Run pod security | Agent runs as uid 1001 with `NoNewPrivs=1` and no capabilities. Seccomp is `RuntimeDefault`. No ServiceAccount token is mounted |
| Callback token | Accepted only on its own run's routes, and returns **401 after the run ends** |
| gVisor | **Works, but experimental.** It needs a privileged DaemonSet that edits containerd on UpCloud-managed nodes. gVisor's default network stack gets dropped by UKS's Cilium datapath ("Unsupported L2 protocol"). Only runsc's experimental `netgofer = "proxy"` mode fixed that. With it, a real Warren run succeeded under gVisor (kernel `4.19.0-gvisor`) and the NetworkPolicy still applied |
| Docker | No run needed Docker. Run pods have no Docker socket or CLI |
| Storage | Block volumes only (RWO, `Retain`). There's no RWX, so the repo cache stays off. PVC volumes outlive the cluster and must be deleted separately |

### UKS problems found

1. **The control-plane IP filter misbehaves, contrary to UpCloud's docs.**
   - An empty filter, and `0.0.0.0/0`, blocked everyone, including the cluster's own nodes.
   - A filter without the cluster's private CIDR blocked every node added after creation, so autoscaling silently stalled.
   - This cost two clusters. The working rule: always set the filter, and include the private network CIDR plus each operator address.
2. **There's no managed autoscaler.** You install UpCloud's build yourself. Its newest image is `v1.29.5`, against Kubernetes 1.36. Its first resize returned HTTP 500, and it blocks its whole loop while a node group is resizing.
3. **The cluster never shrinks below 2 nodes.** UKS's managed cilium-operator and coredns run 2 replicas each, so the autoscaler keeps 2 nodes.
4. **Cold starts take about 2.5–3 minutes** without placeholder pods.

### Cost (UpCloud, USD)

| Scenario | Monthly |
|---|---|
| **Spike actual** (3 clusters, about 6 node-hours, IPs, volumes) | **$0.57** total |
| UKS, capped at ≤3 concurrent subscription runs | about **$91**: a 2-node floor of 2 × ($37 node + $6.50 disk), plus about $4 of PVCs. Three runs fit on 2 nodes, so no bursts are needed |
| Same, plus one placeholder node for about 4 s starts | about $135 |
| Single VM for the same workload (`CLOUDNATIVE-4xCPU-8GB` + 50 GB) | about **$44** |
| *Footnote:* original scenario, 10 concurrent at default requests | about $185 (4 nodes) |
| *Footnote:* original scenario, 300 runs/day with peaks of 30 | about $150 (2-node base + about 8 burst nodes × 4 h/day). These two volumes aren't subscription-compatible |

### Recommendation

**Don't adopt UKS for now.**
- Under subscription pricing, Warren is capped at a few concurrent runs, so Kubernetes' elasticity goes unused.
- UKS would cost about twice a single VM for the same work.
- It brings real operational rough edges: the IP filter, a self-installed and outdated autoscaler, the 2-node floor, and node-level OOM on small nodes.

What UKS does well:
- Run isolation is good: enforced NetworkPolicy, kubelet access blocked, no SA token, per-run tokens. In some respects it's stronger than the GKE baseline.
- Placeholder pods make starts as fast as on a VM.

**Revisit UKS if** concurrency needs outgrow one VM. That would mean each person bringing their own credentials, or API-billed client work. It would also make sense if per-run kernel isolation (gVisor) becomes a requirement and UpCloud supports it properly.

**Console location: (a) in the cluster**, if Warren moves to Kubernetes.
- This spike ran option A end to end with no workarounds. The callbacks use the in-cluster Service.
- Option (b) would need three extra pieces: a route from run pods back to Playpen, the out-of-cluster kubeconfig workaround (Bun can't use UKS's client-certificate kubeconfig), and a new home for the repo cache.
- Private access worked through `kubectl port-forward`. The Tailscale operator wasn't installed because its OAuth client wasn't supplied. Note for anyone installing it: UKS already runs Cilium with `bpf-lb-sock=false`, so the documented Cilium tweak isn't needed.

### Teardown

- **Deleted:** all 3 clusters, their volumes (they're kept by the `Retain` policy, so they need a separate delete) and both private networks. `upctl` shows no spike resource left.
- **Cleaned on upcloud-1:** all Docker images and build cache, and the local credential copies.
- **Left for Trent to revoke or delete:**
  1. The UpCloud API token
  2. The GHCR `write:packages` PAT, and the three private packages `warren`, `warren-agent` and `warren-workspace-init`
  3. The repo-scoped PAT for `warren-uks-spike-test`. **Revoke this one now.** A pre-existing Warren bug printed it in plain text in a run pod's logs; the cluster and its logs are now deleted.
  4. The `claude setup-token` token
  5. The test repo `TrentBrown/warren-uks-spike-test`

### Follow-ups

These are proposed, not yet filed:
- **Security:** Warren's `workspace-init` logs the clone URL, including `x-access-token`, when a clone fails.
- The claude-code adapter never passes `--model`, so run models fall back to the CLI default.
- A provider-neutral `warren doctor k8s` command that automates this spike's isolation checks.
- An OpenTofu module for UKS, to replace the scripts in `deploy/upcloud/`.

Evidence is in `docs/issues/spike/upcloud-k8s/evidence/`. The runbook is `docs/RUNBOOK-K8S.md` §10. Code and docs are in PR #2.



<!-- comment https://github.com/TrentBrown/warren/issues/1#issuecomment-7363520948 by TrentBrown at 2026-12-03T00:43:42Z -->

Follow-ups from the final report are filed as issues:

- #6: **security**: `workspace-init` logs the git token when a clone fails
- #7: the claude-code adapter ignores the model override
- #8: redact credentials when events are persisted, not only when they are shown
- #9: a provider-neutral `warren doctor k8s` check
- #10: an OpenTofu module for UKS (low priority)


<!-- comment https://github.com/TrentBrown/warren/issues/1#issuecomment-7363954877 by TrentBrown at 2026-12-03T01:06:18Z -->

## Addendum to the final report: full measurement tables

The final report's measurement table summarized the density passes and showed only time to agent start. These are the complete figures. Raw evidence is in `docs/issues/spike/upcloud-k8s/evidence/` (p10, p11, p13) in PR #2.

### Start latency

The clock starts at `warren run` dispatch.
- **First event** is the first run event of any kind. Warren streams Kubernetes scheduling warnings as run events, so on a cold node this arrives while the pod is still Pending.
- **Agent start** is Claude Code's init event. The report's start numbers use this column.

| Sample | Node state | First event | Agent start |
|---|---|---|---|
| warm, first image pull | existing node, images not cached | 54.2 s | 54.2 s |
| warm 1 | images cached | 4.3 s | 4.3 s |
| warm 2 | images cached | 5.4 s | 5.4 s |
| cold 1 | new node from the autoscaler | 1.0 s (FailedScheduling) | 181.3 s |
| cold 2 | new node from the autoscaler | 0.9 s (FailedScheduling) | 160.4 s |
| placeholder 1 | preempted a placeholder pod | 3.9 s | 3.9 s |
| placeholder 2 | preempted a placeholder pod | 3.0 s | 3.0 s |
| gVisor | warm node, `runtimeClass: gvisor` | 4.4 s | 4.4 s |

### Density passes

Synthetic run-shaped pods, 20 per pass. Load per pod is an assumed 700 MiB plus 0.3 CPU, not a measured profile. There were 3 nodes of `CLOUDNATIVE-4xCPU-8GB`.

| Pass | Running / Pending | Pods per node | Node CPU (top) | Node memory (top) | Pod CPU avg (min–max) | Pod memory avg | OOMKilled | CPU throttled periods |
|---|---|---|---|---|---|---|---|---|
| 1: requests 1 CPU / 2 GiB | 8 / 12 | 2, 3, 3 | 18%, 28%, 23% | 37%, 38%, 37% | 310m (300–323m) | 705 MiB | 0 | 0 of 1,345 |
| 2: requests 250m / 1 GiB | 19 / 1 | 5, 7, 7 | 39%, 53%, 53% | 65%, 76%, 75% | 306m (259–340m) | 704 MiB | 0 | 0 of 3,980 |
| 2, after a +1.5 GiB spike in 3 pods on one node | 18 running | 5, 6, 7 | 39%, 46%, 53% | 65%, 83%, 75% | 301m | 788 MiB | **2**, plus a node-level OOM that also killed cilium-operator and the konnectivity agent (both recovered) | 0 |

### Scale-down

| Event | Time |
|---|---|
| Last run ended → idle node deleted | 917 s: unneeded after 253 s, then the 10-minute default timer |
| Density pods deleted → node removal started | about 628 s. The deletion time for this node wasn't captured |

### Spend

$0.57 posted so far. UpCloud bills per started hour and may still post some hours, so the upper bound is about $1.10. Details are in evidence/p13.

