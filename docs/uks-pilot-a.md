# Pilot A · Can UpCloud add a worker and release it?

**Preparation only. No permission to spend or provision.** Warren stays on
Playpen. The question for a future live exercise is whether one Chicago
worker group can grow from two to three and return to two without manual
resizing. It must then be possible to remove the whole experiment and
account for every charge. No live result is recorded here.

## Run the offline check

From a clean trusted checkout on Linux use the [preview prerequisites](../deploy/upcloud/README.md#preview-locally)
including OpenTofu 1.13.11, Bun from `.bun-version`, jq, Bash and kubectl with
Kustomize. Install the locked dependencies. The first install or provider
initialization can download public packages. For disconnected use, preinstall
dependencies and configure a trusted local mirror with an absolute
`TF_CLI_CONFIG_FILE`. Use a trusted absolute tool path and scratch location.

```sh
bun install --frozen-lockfile --ignore-scripts
deploy/upcloud/check-pilot-a.sh
```

This command takes no arguments. It stages only the [UKS module](../deploy/upcloud/uks/main.tf),
lock and a [plan-only mock](../deploy/upcloud/pilot-a/mock.tftest.hcl) in a new
private directory, isolates tool environments, disables the backend and
removes the scratch directory on exit. It checks four proposed creations,
renders the six autoscaler objects locally and checks the separate
[synthetic load](../deploy/upcloud/pilot-a/load.yaml). It needs no account,
operator profile, kubeconfig or Warren service. A nonzero exit stops review.
Never use its documentation address, subnet or UUID as live inputs.

The report predicts these stages. It assumes one eligible hostname per
worker, enough schedulable capacity on each, a working autoscaler and a
successful drain.

| Stage | Ready workers | Placed test pods | Waiting for a worker |
|---|---:|---:|---:|
| Add load on the initial pair | 2 | 2 | 1 |
| Scale up | 3 | 3 | 0 |
| Remove all load and allow scale-down | 2 | 0 | 0 |

Each inert Linux amd64 pause container reserves and caps one CPU, 4 GiB
of memory and 10 GiB of ephemeral storage. These reservations do not fill
the disk or exercise throughput. [Required pod anti-affinity](https://kubernetes.io/docs/concepts/scheduling-eviction/assign-pod-node/)
prevents two replicas sharing a hostname. This makes the third replica
unschedulable on the original pair. A pull failure or a pod starting up
can also look Pending. Only scheduler and autoscaler evidence establishes
the intended cause. This exercise says nothing about mixed Warren jobs.

## What stays on Playpen

Keep the existing Warren server, console, database, history and runtime
unchanged. [The application preflight](https://github.com/TrentBrown/warren/pull/45)
assumes an in-cluster server. Do not use its full kit, application overlay,
deployment helper or image publisher here. Pilot A needs no application
volumes, PostgreSQL, GHCR login for Warren, Git write token, Warren API
token or model subscription. The three Warren images and the 15 GiB of
application claims are outside this inventory. Keep burst, warm capacity
and experimental runtimes off.

For a later Warren pilot, test restricted API access from Playpen and a
private, authenticated return path from run pods for events, credentials
and finalization. The [current callback](../src/runtime/k8s/pod-env.ts)
uses in-cluster DNS and the [runtime choice](../src/runtime/registry.ts)
is per server at boot. A kubeconfig alone will not make callbacks work or
enable simultaneous local and remote dispatch. Review interruption,
reconciliation, placement, image pulls and model authorization before
switching anything. Do not expose Playpen publicly for this experiment.

## Approval record · complete privately before spending

Copy this form into protected operator storage. Record times in UTC and use
references to private evidence. Keep identifiers, plan files, credentials,
logs, state and network details out of Git and PRs. Every blank or failed
check is a stop. An offline pass supplies none of the live approvals.

- [ ] Owner ___, emergency contact ___, date/window ___, reviewed commit ___,
  tool versions and provider lock ___, account and billing currency ___.
  Confirm a disposable target with unique names and an inventory baseline
  across all zones, including pending allocations and the existing VM fleet.
- [ ] Account evidence ___, checked at ___. Confirm Chicago `us-chi1`,
  [development control plane](https://upcloud.com/docs/products/managed-kubernetes/billing/)
  `dev-md`, and actual capacity for three `STARTER-4xCPU-16GB` workers.
  Check spare quota for 12 cores, 49,152 MiB RAM, 150 GiB Standard,
  three public IPv4s, one cluster, one router and one private network.
  Verify disk units, tier and network accounting with UpCloud. Add margin
  for pending work, replacement overlap and retained resources.
- [ ] Network review ___, approved operator egress /32 ___, unique private
  /24 ___, DNS and routing ___, registry access ___. Check overlap with
  connected networks, VPNs, pod and Service ranges. Limit API access to the
  operator and joining nodes. No public application endpoint, load balancer,
  Playpen route or ingress. Confirm NetworkPolicy enforcement is available.
- [ ] Compatibility evidence ___, support reference ___, image digests ___.
  Verify the actual UKS Kubernetes minor version and compatible kubectl,
  provider and [UpCloud autoscaler](https://upcloud.com/docs/guides/cluster-autoscaler/).
  The module uses the platform default version. The repository renders
  `ghcr.io/upcloudltd/autoscaler:v1.29.5`. **Compatibility is unverified.**
  Confirm support, pullability and provenance, including the pinned
  Linux amd64 [pause manifest](https://registry.k8s.io/v2/pause/manifests/3.10.1).
  Stop for a reviewed update on mismatch. Check no competing autoscaler.
- [ ] Encrypted state directory and verified mount ___, one operator/writer
  session ___, off-host encrypted backup location ___, separate recovery
  identity and isolated restore test ___, recovery time ___. Use a fresh
  private directory with restrictive permissions for the reviewed module,
  lock, private variables, every OpenTofu operation, plan, state and backup.
  Confirm the encrypted mount before each write. Disable parallel writers
  including automation. Keep state locks. Verify recovery of synthetic data
  first. Get explicit permission before any off-host transfer.
- [ ] Access review ___, reviewer ___, timestamp ___. Use read-only account
  access for inventory. Review separate short-lived operator permissions for
  provisioning, kubeconfig access and removal, plus the smallest supported
  autoscaler permissions to view the cluster and resize its group. Confirm
  scopes, expiry through cleanup, revocation and audit. Review cluster-wide
  [RBAC](../deploy/k8s/overlays/upcloud/addons/autoscaler-rbac.yaml).
  No write token in the preview. Do not store tokens in variables files.
- [ ] **Read-only review of the exact proposed plan and access**, reviewer ___,
  UTC ___, private plan digest ___, expiry ___, decision ___. With separate
  permission for account reads, use the locked module in the empty protected
  state directory with reviewed private inputs. Review a saved, non-applying
  plan and effective access. Require creates only for the named router,
  private network, cluster and single group `workers` at initial 2, min 2,
  max 3. Check actual API filters and disabled kubeconfig fetch. Confirm the
  [autoscaler owns later resizes](https://upcloud.com/docs/guides/scale-managed-kubernetes-cluster/).
  No changes to existing resources. Reject unknown scope, replacements,
  changed inputs, stale plan or missing authority. Review and reapprove any
  change. An infrastructure plan alone does not enforce the autoscaler cap.
- [ ] Rates and worst-case estimate ___, margin ___, cleanup reserve ___.
  At [public Starter prices](https://upcloud.com/global/pricing/) checked
  17 December 2026, each worker is $32 per 28-day billing cap with IPv4
  and 50 GB Standard bundled. At $32 / 672 per started hour, three workers
  for four started hours each would cost about **$0.58 rounded up** in
  worker charges with a free development control plane. Round each lifetime
  separately. This example excludes replacements, retention, taxes and other
  extras. Verify actual rates and include those costs through final removal.
  Do not proceed unless the projection stays under **US$5** with headroom.
- [ ] Stop owner ___, independent alarms tested ___, start ___, deadlines ___.
  Plan for four hours from first charge. Start the timer **before the first
  billable request** and use the earlier deadline. Check elapsed time and
  projected charges every 30 minutes and before any change. Set independent
  alarms for 90 minutes (check remaining reserve), 120 (stop testing), 180
  (escalate unresolved cleanup) and 240 (absolute deadline). Reserve the last
  two hours for recovery, removal and billing verification. Neither limit
  is automatic. Stop sooner if either reserve is at risk.
- [ ] Fresh owner approval for exact plan and spend ___, add-ons and synthetic
  test ___, permitted backup transfers ___, scope and authority for teardown
  including partial creation ___, abort owner and escalation path ___.
  Require the complete set before starting. Approval of this guide alone
  grants none of them.

**Stop here. The remaining sections describe a future authorized run.**

## Future observation record

Use only the approved cluster context. Keep watchers and timers independent
of Warren. Record timestamps, counts, events and evidence references privately.
Start each phase timer at the action, including provisioning. On timeout or
unexplained drift, mark the phase failed or inconclusive and go to cleanup.
The global deadlines always win. Do not extend the test to get a pass.

1. **Baseline, up to 30 minutes.** Reconfirm scope, state, timers and budget.
   Apply only the reviewed saved plan under the approved operator identity.
   Back up encrypted state after changes. Retrieve a dedicated short-lived
   kubeconfig privately. Match API endpoint, cluster UUID, context, ownership
   and the provider group against the plan. Confirm two healthy, schedulable
   Linux amd64 nodes on distinct hostnames. Check allocatable CPU, memory
   and temporary storage after system pods, image pulls and eviction margins.
   Check admission policies, taints, disk and memory pressure, and that
   namespace `pilot-a` and the autoscaler objects do not already exist.
   Baseline UTC ___, node IDs and provider counts ___, headroom ___.
2. **Controller, up to 15 minutes.** From the same protected directory inspect
   the nonsecret `addons` output. Render it using the reviewed
   [renderer](../scripts/render-upcloud-addons.ts) without optional flags.
   Require the real UUID, one group, `--nodes=2:3:workers`,
   `--max-nodes-total=3`, UpCloud and scale-down enabled. Independently
   inspect the five identity/RBAC objects and one Deployment. Verify the image
   digest again. Use the approved secret manager to provide only the scoped
   controller token as key `token` of `kube-system/upcloud-autoscaler`.
   Install only the reviewed six objects. Verify one healthy controller, no
   permission failures and a stable pair. UTC ___, identity and logs ___.
3. **Demand and growth, up to 30 minutes.** Start timestamped node, pod,
   scheduler event, controller log and provider group observations **before**
   creating load. Review the namespace and deny policy first, confirm they
   are effective, then create the exact three-replica Deployment from the
   reviewed fixture. Confirm requests and separation on admitted pods.
   Record two assigned replicas and the third unassigned with a scheduling
   failure due to hostname separation. Capture controller scale-up evidence,
   group change to three, a third Ready node and three Ready replicas on
   distinct nodes. No manual resize. If events are missed, mark evidence
   incomplete. Initial placement ___, reason ___, scale request ___,
   provider count ___, Ready times ___, final placement ___.
4. **Release, up to 40 minutes.** Scale the test Deployment to zero and
   verify no test pods remain. Observe controller scale-down and provider
   drain/removal, then two Ready workers and exactly two active provider
   nodes with no pending changes for five minutes. Any eligible worker may
   leave. Check for unexpected retained disks or IPs. Removing a Kubernetes
   Node object cannot prove billing stopped. Load removed ___, drain ___,
   stable two ___, provider evidence ___, elapsed times ___.

Useful observation commands with the verified context in a dedicated shell
include `kubectl get nodes -o wide`, `kubectl -n pilot-a get pods -o wide`,
`kubectl -n pilot-a get events --watch` and
`kubectl -n kube-system logs deployment/cluster-autoscaler --follow`.
Correlate with provider inventory. Keep logs private. Record PASS only for
the entire observed sequence. Report teardown separately.

## Abort and cleanup

Stop on lost access or ownership, unexpected spend, version or identity
drift, unhealthy nodes, leaked credentials, unrelated workloads, an
unexplained Pending pod, stuck drain, excess workers or any deadline risk.
Do not force a drain, widen access, raise limits or blindly retry.
On partial creation freeze new work, reconcile the actual account inventory
to state and plan, and preserve logs and encrypted state. Use only approved
cleanup authority. Escalate immediately for uncertain ownership, missing
state, limited access or insufficient time. Never wait for the deadline
while costs continue.

- [ ] Stop synthetic demand. If the context and ownership are verified,
  remove only the experiment's workload and namespace, stop the autoscaler
  and remove only its owned objects and Secret. Revoke controller access.
  If the cluster cannot be reached, verify provider ownership separately
  and escalate any uncertain action. Do not depend on a successful
  scale-down for cleanup.
- [ ] Save and verify encrypted state and approved off-host copy. Check
  isolated recovery without connecting a second writer. Compare inventory
  and review a fresh destruction plan from the same state under the sole
  writer. Only remove the approved experimental resources. Stop on any
  discrepancy. Never delete individual managed VMs as a shortcut.
- [ ] Verify cluster and worker group removal, then network and router
  removal. Compare all-zone inventory to baseline, including pending
  operations, disks, IPs, snapshots and load balancers. Revoke remaining
  temporary access, retain protected evidence and lock storage. Keep the
  owner engaged for residual charges or delayed billing.
- [ ] Teardown UTC ___, residual resources ___, final invoice or pending
  follow-up owner ___, total charges ___, elapsed ___, recovery evidence ___,
  outcome and deviations ___. No closure until residuals and billing agree.
