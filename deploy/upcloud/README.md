# UpCloud Managed Kubernetes (UKS) spike scripts

These scripts reproduce the TrentBrown/warren#1 spike, which ran warren's `k8s` runtime on a UKS Development cluster.
They are spike tooling, not a supported installer.
The findings are in `docs/RUNBOOK-K8S.md`, section "UpCloud Managed Kubernetes (spike)".

## Files

| File | Purpose |
|---|---|
| `build-push.sh` | Builds the three warren images, scans each one for credential files, pushes it to GHCR, then deletes it locally and prunes the build cache. |
| `deploy.sh` | Creates the Secrets and pull secret, then applies the gitignored `deploy/k8s/overlays/upcloud-live` overlay. |
| `density.sh` | Starts synthetic pods that have the run-pod shape, for packing and autoscaler tests. These pods make no model calls. |
| `inventory.sh` | Prints the UpCloud resources that matter to the spike, in every zone. It is read-only, and it fails if a listing fails. |
| `check-overlay-render.sh` | Renders the `upcloud` overlay with `kubectl kustomize` and checks the result. |
| `print-evidence.sh` | Prints the committed spike evidence with git blob ids, for review receipts. |
| `sample-density.sh` | Samples one density pass: phases, pods per node, node and pod usage, OOMKills and CPU throttling. |

The cluster autoscaler manifest is `deploy/k8s/overlays/upcloud/addons/cluster-autoscaler.yaml`.

## Settings

- `WARREN_UKS_SECRETS` is a directory of 0600 files: `upcloud-token`, `ghcr-pat`, `repo-pat`, `postgres-password`, `warren-api-token` and `claude-oauth-token`.
  The default is `~/.config/warren-uks-spike`.
  Keep this directory out of the repository.
- `GHCR_OWNER` is the lower-case GHCR namespace for the images.
- `GHCR_USER` is the GitHub login that owns the GHCR token.
- `KUBECONFIG` selects the cluster for `deploy.sh`, `density.sh` and `sample-density.sh`.
  The default is `~/.kube/uks.yaml`, the path that runbook section 10.7 writes.
- `DOCKER` is the docker command that `build-push.sh` runs.
  The default is `docker`.
- `IMAGE_TAG` is the image tag.
  The default is the short commit SHA.

## Order

1. Create the network and the cluster with `upctl`.
   Section 10.7 of the runbook has the commands.
2. Log in to GHCR and run `build-push.sh`.
   Use the same docker command for both.
   Set `DOCKER="sudo docker"` when your user is not in the docker group.
   GitHub creates the packages as private, and `deploy.sh` creates the `ghcr-pull` pull secret.
3. Install the autoscaler.
4. Run `deploy.sh`.
5. Register the project and run `warren doctor`.
6. When you finish, follow the runbook teardown steps.
   UKS storage classes use `Retain`, so PVC volumes stay after you delete the cluster.
   Delete those volumes with `upctl storage delete`.
