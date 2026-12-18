# Warren on UpCloud Managed Kubernetes (UKS)

For private, fixed two-worker development, start with the [offline synthetic profile](../../docs/uks-private-dev.md).

For **infrastructure only**, start with [Pilot A](../../docs/uks-pilot-a.md).
It keeps Warren on Playpen and exercises a separate mock plan without application secrets.

For the separate in-cluster Warren deployment follow the [pilot readiness guide](../../docs/uks-readiness.md).
It uses two to three `STARTER-4xCPU-16GB` workers in one group. The module accepts
this exact Starter size alongside the existing Cloud Native plans. This change
rejects `STARTER-4xCPU-8GB` inputs, including old kits. Prepare a fresh kit and
repeat the pilot preflight for the merged revision. For existing infrastructure,
review replacement and recovery separately before considering an upgrade.

Start with the [OpenTofu module](uks/main.tf). It describes a router, a private DHCP network,
a UKS cluster and its worker groups. Kustomize renders the add-ons separately.
The [December spike](../../docs/RUNBOOK-K8S.md#10-upcloud-managed-kubernetes-spike)
records measurements and limitations of the original manual setup.

## Preview locally

For the separate 10–20 job [burst rehearsal](../../docs/uks-burst.md), run
`bun --no-env-file scripts/uks/burst.ts`. The pilot defaults stay unchanged.

For a disconnected application and scaling check after dependency installation, run
`bun --no-env-file scripts/uks/rehearse.ts`. See the [offline rehearsal and recovery checklist](../../docs/uks-rehearsal.md).
The example now permits up to ten billable workers if used live. Review or lower this ceiling first.

Run from the repository root on Linux with Bun from the repository's version file,
OpenTofu 1.13.11, kubectl with Kustomize (tested with 1.37.3), jq and Git.
Installation needs network access or a populated cache. The preview uses a mock
provider, a fixture UUID and a fresh working directory. It needs no cloud login,
cluster connection or live state.

```bash
bun install --frozen-lockfile --ignore-scripts
deploy/upcloud/check-uks.sh
```

The [example](uks/example.tfvars) plans a dev-md cluster in us-chi1 with two
CLOUDNATIVE-4xCPU-8GB workers. The autoscaler range is 2–10 nodes. The second
simulation uses prod-md-ha with two groups and a combined ceiling of nine.
The script prints both resource summaries and the rendered scaling arguments.
It also generates a disposable pilot kit, checks its mock plan and verifies the
rendered pilot autoscaler bounds. Keep the 2–10 example out of the pilot.
For the full simulated plans, run these commands in a fresh checkout.

```bash
tofu -chdir=deploy/upcloud/uks init -backend=false -lockfile=readonly
tofu -chdir=deploy/upcloud/uks test -var-file=example.tfvars -verbose
```

To inspect the add-ons directly, pipe a fixture into the same renderer used for
live output. This command prints YAML to stdout.

```bash
bun scripts/render-upcloud-addons.ts <<'JSON'
{"cluster_id":"00000000-0000-4000-8000-000000000010","groups":{"workers":{"min":2,"max":10}}}
JSON
```

The default includes the autoscaler Deployment and permissions from
[UpCloud's pinned example](https://github.com/UpCloudLtd/autoscaler/blob/a108dd2e5a2bb3069e783a3f8d4630c193d389ae/cluster-autoscaler/cloudprovider/upcloud/examples/rbac.yaml)
([license](../k8s/overlays/upcloud/addons/LICENSE.autoscaler)). It references
the existing upcloud-autoscaler Secret in kube-system. Add either or both flags to the renderer.

- `--warm example:abc123` selects the GHCR owner and tag of both Warren images.
  This reserves three run-sized slots and can increase the idle node count.
- `--gvisor` includes an experimental privileged installer and RuntimeClass.
  It modifies containerd and restarts it on managed nodes. Review [the limitations](../../docs/RUNBOOK-K8S.md#105-gvisor) first.

The preview ends here. Live node joins, actual provider updates, costs and recovery remain unverified.

## Files

| File | Purpose |
|---|---|
| `check-uks.sh` | Runs the mock plans, renders both configurations and exercises the deployment tests locally. |
| `build-push.sh` | Builds the three warren images, scans each one for credential files, pushes it to GHCR, then deletes it locally and prunes the build cache. |
| `deploy.sh` | Creates the Secrets and pull secret, then applies the gitignored `deploy/k8s/overlays/upcloud-live` overlay. |
| `density.sh` | Starts synthetic pods that have the run-pod shape, for packing and autoscaler tests. These pods make no model calls. |
| `inventory.sh` | Prints the UpCloud resources that matter to the spike, in every zone. It is read-only, and it fails if a listing fails. |
| `check-overlay-render.sh` | Renders the `upcloud` overlay with `kubectl kustomize` and checks the result. |
| `print-evidence.sh` | Prints the committed spike evidence with git blob ids, for review receipts. |
| `sample-density.sh` | Samples one density pass: phases, pods per node, node and pod usage, OOMKills and CPU throttling. |

## Settings for the application helpers

- `WARREN_UKS_SECRETS` is a directory of 0600 files: `upcloud-token`, `ghcr-pat`, `repo-pat`, `postgres-password`, `warren-api-token` and `claude-oauth-token`.
  The default is `~/.config/warren-uks-spike`.
  Keep this directory out of the repository.
- `GHCR_OWNER` is the lower-case GHCR namespace for the images.
- `GHCR_USER` is the GitHub login that owns the GHCR token.
- `KUBECONFIG` selects the cluster for `deploy.sh`, `density.sh` and `sample-density.sh`.
  The default is `~/.kube/uks.yaml`. Select the intended cluster explicitly.
- `DOCKER` is the docker command that `build-push.sh` runs.
  The default is `docker`.
- `IMAGE_TAG` is the image tag.
  The default is the short commit SHA.

## Future live rollout

These steps require separate authorization and incur charges. Use one private
state location per cluster, restrict access and back it up. The module uses local
state by default. Keep real inputs in the ignored terraform.tfvars file beside
the example, saved plans with a .tfplan extension and local renders in the
ignored live directory under the module. Never use the documentation IP for a live plan.

1. Copy the example to terraform.tfvars. Set a unique name, zone, plan, a private
   subnet large enough for peak capacity and distinct from existing networks, and
   the actual operator egress /32s. The module adds the subnet to the API filter
   for worker joins. It uses standard UKS node connectivity, including public
   addresses, with a private network between nodes. Verify available versions,
   plans, quotas, disk defaults and prices. UKS chooses the default Kubernetes
   version. Check compatibility with the spike's pinned autoscaler image.
2. Provide the UpCloud provider token through the environment. In the module
   directory run `tofu init -lockfile=readonly`, then `tofu plan -out=change.tfplan`.
   Review the resource identities, filter, capacity and replacements before
   applying the reviewed plan. Resolve unexpected drift before continuing.
3. Obtain kubeconfig separately with `upctl kubernetes config` for the new cluster.
   Store it privately outside the checkout. Check the context and node readiness.
   Create the upcloud-autoscaler Secret in kube-system with key token from a
   restricted credential file. From the repository root, render the cluster-specific
   manifests and inspect the cluster UUID, ranges, ceiling and permissions before applying.

   ```bash
   tofu -chdir=deploy/upcloud/uks output -json addons | bun scripts/render-upcloud-addons.ts
   ```

4. Install the default render. Log in to GHCR and run the image helper with the
   same Docker client. Prepare the [live overlay](../k8s/overlays/upcloud/kustomization.yaml)
   with the pinned image tag and Git identity. Set `WARREN_K8S_IMAGE_PULL_POLICY=Always` for the isolation test. Run the deployment helper, which
   creates both namespaces and configures their pull secrets. Render again with
   any approved options after their prerequisites exist. Apply the reviewed YAML.
   Removing an option from a render leaves previously installed resources in place.
5. Port-forward the Warren service privately, register a test project and run
   `warren doctor`. Check isolation and a real branch delivery. Test a bounded
   burst, node joins, workload continuity and return to the idle floor. Compare
   the cloud inventory with registered nodes, then run another plan. Investigate
   proposed replacements or count resets before making changes.

### Capacity changes and teardown

OpenTofu sets each initial count at creation. It ignores later count drift so
the autoscaler can resize groups. After changing group bounds, update the
module outputs and render and install the matching autoscaler settings again.
Increasing a minimum alone does not add nodes. Pause the autoscaler before
manual resizing or group changes, keep a live node in each group and check
pending pods and disruption budgets. See [UpCloud's scaling guide](https://upcloud.com/docs/guides/scale-managed-kubernetes-cluster/).

For an authorized teardown, stop dispatch, finish active runs, back up data and
record the volume IDs. Stop the autoscaler and remove add-ons and Warren
namespaces before destroying the managed resources through the same OpenTofu
state. Review a destroy plan first. UKS retains PVC volumes. Verify ownership
and backup recovery before separately approving deletion of retained data.
Run the inventory helper and check for leftover nodes, disks and private networks.
