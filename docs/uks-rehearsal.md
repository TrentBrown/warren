# Rehearse Warren on UpCloud before provisioning

Start in the Warren repository root with the pinned Bun version, installed
dependencies and kubectl with Kustomize. See [preview setup](../deploy/upcloud/README.md#preview-locally)
for installation. Once those are present this command works disconnected.

```sh
bun --no-env-file scripts/uks/rehearse.ts
```

Expect exit 0 and a JSON report labeled **Offline simulation**. A failed
check exits nonzero. Use `bun test scripts/uks` to isolate a failure. Use
a trusted checkout and tools. The command needs no kubeconfig, token,
operator overlay, OpenTofu state, registry, agent or running service.
Never apply the [rehearsal overlay](../deploy/k8s/overlays/upcloud-rehearsal/kustomization.yaml).
It uses deliberately unusable image names and an invented Git author.

The standalone command uses a fixed example. To check the infrastructure
inputs too, run `deploy/upcloud/check-uks.sh`. This separate preview requires
OpenTofu, Git and jq and may download the locked provider. It checks the
initial node count and pipes only the example mock plan's add-on output to
the same command with `--mock-plan`. That mode accepts just this JSON value.
Use unique keys and plain integer worker counts. Decimal and exponent forms fail validation.

```json
{"cluster_id":"00000000-0000-4000-8000-000000000010","groups":{"workers":{"min":2,"max":10}}}
```

## Read the result

For first-attempt refusals without simulated retries and the separate 16 GiB
worker model, see [the burst rehearsal](uks-burst.md).

Warren's UKS deployment defaults to three active runs per project. Extra
workers cannot raise that cap. In the model a single project submits a whole
burst. Warren decides which runs can create a pod. Each simulated worker
offers two slots. The two initial CLOUDNATIVE-4xCPU-8GB workers therefore
cover four runs. Only admitted runs beyond those slots drive modeled growth.

| Jobs | Project cap | Peak active | Waiting for new slots | Peak workers | Deferrals | Backoff clock |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 10 | 3 | 3 | 0 | 2 | 12 | 90 s |
| 10 | 20 | 10 | 6 | 5 | 0 | 0 s |
| 20 | 3 | 3 | 0 | 2 | 57 | 180 s |
| 20 | 20 | 20 | 16 | 10 | 0 | 0 s |

All four cases must complete each logical job once and drain to two workers.
`peakPending` counts the shortfall against idle slots. Deferrals count refused
attempts, so one job can contribute several. The backoff clock counts only
time advanced to retry, with overlapping waits. Zero means no retry delay.
It says nothing about job duration, scale-up time, scale-down time or cost.

The script uses Warren's Kubernetes provider with an in-memory pod list and
create operation. It checks the rendered control plane, Postgres, Service,
storage, secret references and generated run pods. The server must mount its
API token and have the run namespace permissions. Run pods must disable token
automount. Only declarations are checked. Admission is serialized.
Every accepted pod is immediately visible as Pending. Within each wave the
model supplies the required workers, moves pods to Running and finishes them
before retrying deferred work. Run requests are 1 CPU, 2 GiB memory and 10 GiB
ephemeral storage. Real packing also depends on allocatable resources, system
pods, the control plane, image storage and scheduling constraints.

Only the synthetic project sets `admission.maxConcurrentRuns` to 20 through
the project configuration schema. Cluster-wide limits still apply. The mixed
case defers one job behind three active runs on its project, then 20 Pending
pods from other projects, then completes it at virtual second 60. The queue
case admits run 50 and refuses run 51. These boundary snapshots test Warren
independently of worker fit and Kubernetes quota enforcement. The run namespace
also declares a 50-pod quota. Leave headroom for witnesses and other workloads.

## What the retry exercise guarantees

The model retains each logical ID for up to eight attempts. It retries only
a known pre-create capacity refusal that Warren maps to HTTP 429 with code
`runtime_admission_rejected` and a matching positive integer `Retry-After`.
The reason comes from the typed error inside Warren. The model waits at
least the advertised seconds. Persistent pressure or an ambiguous response
fails the exercise.

This adds no automatic retry to the production coordinator. A real refusal
can leave a failed Warren run record. Keep a durable mapping from logical
job to attempts and run IDs. On a timeout, connection loss or unclear reply,
stop and reconcile the Warren run history, pods and delivered branches before
resubmitting. A blind retry could duplicate work.

## Future live checklist

**Stop here until provisioning and the test budget are authorized.** Follow the
[UKS rollout](../deploy/upcloud/README.md#future-live-rollout) separately.

1. Check the account, zone, network, API filters, cluster version and autoscaler
   compatibility. Confirm compute, IP, volume and model quotas. Agree a cost
   ceiling, maximum workers, time limit and abort owner. Start small. Ten
   workers is a ceiling that can incur charges. Verify private state location,
   backup access and recovery ownership before applying a reviewed plan.
2. Use a private live overlay with matching immutable image versions and a
   real Git identity. Check image pulls, `ghcr-pull` on Warren's account and
   the default account patches in both namespaces. Verify the API, database,
   Git and subscription credentials, Postgres credentials and autoscaler
   token privately. A correct Secret name cannot establish valid contents.
   Keep the console private. Verify the intended context and enforcing network
   policy, then run `warren doctor` against the selected instance.
3. Use a disposable repository. Deliver one small change to a branch, verify
   its commit and keep the terminal record. Use a second restricted active
   run, pull policy Always and the dedicated witnesses in the
   [Kubernetes doctor guide](k8s-doctor.md). Require passing isolation and
   callback checks. Verify guidance with `warren steer <run-id> <message>`
   on a suitable active run and confirm receipt in the run history.
4. Establish usable slots with bounded synthetic density tests before adding
   agent load. Check scheduling events, node joins and image pulls. Expand
   only within approved limits, first to ten, then to twenty if warranted.
   Recheck subscription headroom before raising a test project's cap. Track
   IDs, refusals, memory, storage, pending pods and deliveries. Stop new
   dispatch on failed probes, stalled scaling, duplicate or missing work,
   unexpected exposure, sustained pressure or budget risk. Drain safely,
   restore test settings, remove witnesses and confirm the worker floor
   and cloud inventory agree.

## Recovery and separately authorized teardown

- Pause dispatch and reconcile active jobs. Back up private OpenTofu state,
  operator inputs and credential recovery information under restricted,
  encrypted storage. Capture a consistent Postgres dump and Warren data
  volume backup. Record versions, checksums, PVC and volume IDs, reclaim
  policies and resource ownership. The UKS overlay removes the GCS backup job.
- Restore into an isolated target with dispatch and external delivery disabled.
  Verify the state inventory against the expected resource IDs without applying
  changes. Check database integrity, representative project and run records,
  artifacts and file readability. Record the recovery point and elapsed time.
  Stop teardown on any gap. Keep original data until recovery is verified.
- With separate teardown approval, stop scaling, confirm no active work,
  remove the test workloads and add-ons, and review the destroy plan against
  the original state and inventory. Follow the [teardown procedure](../deploy/upcloud/README.md#capacity-changes-and-teardown).
  Audit all zones for remaining clusters, nodes, disks, networks, routers,
  load balancers and IPs. Account for retained volumes and ongoing charges.
  Require separate approval for their deletion. Revoke test credentials and
  retain a private recovery and inventory record.
