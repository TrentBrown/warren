# Warren UKS pilot readiness

Use this procedure before requesting a deployment. Stop after the checks. Nothing here authorizes publication, provisioning, a real agent run, a fleet migration or teardown.

## Chicago Starter pilot

Use a single `workers` group of `STARTER-4xCPU-16GB` in `us-chi1`. Start at two nodes
and scale between two and three. The [UKS data plane](https://upcloud.com/docs/products/managed-kubernetes/data-plane/)
supports Starter and [Chicago offers it](https://upcloud.com/docs/products/cloud-servers/availability/).
Confirm eligibility and capacity for all three nodes in the intended account.
The [development control plane](https://upcloud.com/docs/products/managed-kubernetes/control-plane/)
(`dev-md`) has one instance without redundancy.

Each [Starter worker](https://upcloud.com/docs/products/cloud-servers/configurations/)
bundles four cores, 16 GiB RAM, 50 GiB Standard disk and one public IPv4 address.
[Warren’s own project](../.warren/config.yaml) requests and limits each job to
8 GiB of RAM. An 8 GiB worker cannot satisfy that request alongside system
reservations. A third identical worker cannot help a job that exceeds the
memory available on a single node. Keep the group nonempty.
[UpCloud warns](https://upcloud.com/docs/guides/scale-managed-kubernetes-cluster/)
that a zero-node group can stall the autoscaler.

**Migration.** The module now rejects `STARTER-4xCPU-8GB`. Preserve the
[earlier preflight](https://github.com/TrentBrown/warren/pull/45) as historical
evidence. Do not reuse its kit, quota result or image checks. From the new
merged revision, prepare a fresh kit in a new directory and repeat the full
preflight against that revision and its images. Direct module users with
existing nodes must assess replacement, disruption and recovery separately.

### Illustrative costs

Using [UpCloud's global USD rates](https://upcloud.com/global/pricing/) on
17 December 2026, allow $32 monthly per worker including its disk and IP,
and $0 for dev-md. Separately model the 5 GiB Warren and 10 GiB PostgreSQL
claims as 15 billed GB of MaxIOPS at $0.250 per GB per month, or $3.75.
Verify storage class, units, minimum sizes and retention.

| Workers | Monthly calculation | Estimated total |
|---|---|---|
| Two, including idle time | 2 × $32 + $3.75 | $67.75 |
| Three all month | 3 × $32 + $3.75 | $99.75 |

The third worker adds about $0.0476 per started hour ($32 ÷ 672 hours, using
the 28-day Starter billing cap). Round each worker lifetime up separately.
Replacements can add billable hours. Verify [UKS billing](https://upcloud.com/docs/products/managed-kubernetes/billing/)
and account rates before setting a budget. Estimates exclude taxes,
backups, retained resources, chargeable traffic and model usage.

Compared with the previous 8 GiB Starter estimate of $51.75 per month for two
workers and the same claims, the idle increase is $16 per month or $192 per year.

### Check capacity before a go

Confirm free quota above account-wide usage, including pending allocations in
other zones. In addition to the [probe checks](#optional-read-only-network-preflight), manually
verify at least **150 GiB of Standard storage** for three worker disks and
**15 GiB for application claims** at their actual tier. Add the claims to the
worker total if the tiers coincide. Allow extra capacity and cost for rounding,
retention and overlapping replacements. The profile has no per-tier storage
usage, so a successful probe cannot verify storage headroom.

Check two-worker operation, scale-up to three and a drain with one fewer
worker available. Determine the largest workload mix that can land on one
worker across projects under enforced placement and admission rules. Include
project overrides, initialization, system pods, the Warren server, PostgreSQL
and the autoscaler. Do not assume even spreading.

- Compare CPU, memory and ephemeral storage requests with each worker’s
  allocatable resources after other requests. Separately verify available
  memory against simultaneous peaks.
- Check actual usable boot disk space and filesystem layout. Allow for the OS,
  kubelet, system pods, cached images including upgrades, logs, other workloads
  and eviction margin. Compare the remainder with concurrent peak storage
  footprints. The [default](../src/warren-config/resources-config.ts) request
  and limit are 10 GiB per job including its workspace.

For planning, consider **one 8 GiB job or two ordinary jobs per worker**.
Ordinary jobs request 2 GiB RAM and can use 4 GiB each. These targets have
no enforcement or placement guarantee. For example, with 1 GiB reserved for
the system and all three services together at their combined 3,372 MiB memory
limits, 11,988 MiB remain. An 8 GiB job and a 4 GiB peak need 12,288 MiB.

A burst of 10–20 submissions cannot raise this pilot above three workers.
The default project cap of three active pods uses a snapshot and can be
overridden or exceeded by concurrent submissions. A manual HTTP 429 refusal
requires resubmission. Only admitted pods can wait for Kubernetes placement.
Do not count refused submissions as pending work or rely on them for scaling.

**Stop on unknown or insufficient headroom**, including an unverified
co-location bound. Before dispatch on real workers, if separately authorized,
recheck allocatable resources, memory and disk pressure and placement controls.

## Verify the software

Use a clean, trusted Linux checkout with Git, Bash, tar, the pinned Bun version, kubectl with Kustomize, jq and OpenTofu 1.13.11. Run from the repository root. Install dependencies and cache the locked provider first for a disconnected preview.

```bash
bun install --frozen-lockfile --ignore-scripts
bun --no-env-file scripts/uks/rehearse.ts
deploy/upcloud/check-uks.sh
```

The [original rehearsal](uks-rehearsal.md) models a 2–10 worker example. Preview also tests a separate **2–3 worker pilot** through a generated mock plan, checks local renders, simulates service responses and runs the real coordinator and CLI against loopback. The hosted preview then runs the separate Docker smoke command on the PR head. All fixture addresses, identities, usage and budgets are synthetic. Never grant API access to an example address.

On a Linux amd64 host with a local Docker daemon and enough free disk, run the image checks separately.

```bash
git rev-parse HEAD
deploy/upcloud/smoke-images.sh
```

Use `deploy/upcloud/smoke-images.sh --sudo` if Docker needs noninteractive sudo. The build uses a Git archive of HEAD. It may download public dependencies. It checks server CLI help, Git, Bun, Claude version and initialization of a branch from a local repository. Containers run without networking as UID 1000. Temporary tags and the archive are removed. Build caches remain. Keep the build log with the revision. This does not start a connected server or test a model. The separate publication helper pushes and globally prunes images and caches. Keep it off shared build hosts.

The pilot preview checks the mock plan's add-on output through Kustomize.
Expect exactly `--nodes=2:3:workers` and `--max-nodes-total=3` for this group.
The separate 2–10 Cloud Native example remains a rehearsal only.

## Prepare private inputs

Keep preflights for `106dbe9e` and `78a14053` as historical evidence. Once the
16 GiB change is merged, use that full merged revision for a new profile,
kit, images and preflight. An old kit fails the local comparison. Preserve
it separately and prepare a new directory. Repeat the account, artifact,
network, disk, recovery and budget checks before requesting approval.

### Prepare credentials before private entry

For read-only checks, prepare the first two files below. Save values in a
credential manager and use private entry only. Keep them out of chat, Git,
command arguments, shell history, logs and review material.

1. **`ghcr-pat`** — in GitHub Developer settings, select Personal access tokens,
   Tokens (classic), then Generate new token (classic). Give it a short expiry
   and check only [`read:packages`](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry).
   The login in `registryUser` must be able to pull `warren`, `warren-agent`
   and `warren-workspace-init` under `owner`. Leave repository, write and
   delete scopes unchecked.
2. **`upcloud-token`** — use a dedicated [Limited access workspace member](https://upcloud.com/docs/getting-started/workspaces/api-tokens/)
   with custom read access. Confirm visibility of account limits, usage,
   servers, disks, IPs, networks, routers, UKS, zones, plans and prices.
   As that member, open Workspace settings → API tokens and
   [create a short-lived token](https://upcloud.com/docs/guides/managing-api-tokens/).
   Disable token creation and restrict source IPs to the verified caller where
   possible. Owner and Full access tokens carry write access. If a restricted
   view is unavailable or incomplete, stop and obtain operator verification.
   Hidden inventory cannot count as spare capacity.

The complete local kit check also requires four runtime files. **`repo-pat`**
is for authorized repository operations, **`postgres-password`** for the database,
**`warren-api-token`** for Warren API authentication and **`claude-oauth-token`**
for agent access to Claude. The probe sends only the first two credentials
to their respective services. Registry publication and infrastructure changes
including autoscaler writes require separate authorization and appropriately
scoped access. Keep write credentials out of the preflight.

### Profile and kit

First follow [Protecting the Warren pilot files](uks-protected-storage.md). Verify the encrypted directory **before staging even a draft**. Use the mount check defined there throughout this procedure. Neither host-wide encryption nor FileVault inspection is required. Keep private inputs outside every checkout. Use absolute canonical paths, owner-only directories (0700), single-link regular files (0600) and one writer. Keep shell tracing and debug logging off. Do not put secrets in the profile, command line, source tree or PR.

For a fresh mount, in the same Bash session, keep the renderer's temporary output under the mount too. On resumption verify the existing paths and permissions instead of re-creating directories.

```bash
set -euo pipefail
umask 077
require_pilot_mount || exit 1
private="$clear"
profile="$private/profile.json"
kit="$private/kit"
secrets="$private/credentials"
state="$private/state"
export TMPDIR="$private/tmp"
mkdir -m 700 "$TMPDIR" "$secrets"
```

Create `$profile` privately. Replace **all** example settings. This template deliberately fails validation. Use the actual stable public egress IPv4 /32 of the operator and verify ownership. Check the private RFC1918 /24 against every connected network, VPN, pod and Service range. Confirm the account, Chicago availability, cluster name uniqueness and the version to deploy.

```json
{
  "name": "replace-me",
  "operator": "192.0.2.10/32",
  "subnet": "172.24.20.0/24",
  "owner": "replace-owner",
  "registryUser": "replace-user",
  "revision": "REPLACE_WITH_FULL_40_CHARACTER_LOWERCASE_GIT_SHA",
  "gitName": "Replace Author",
  "gitEmail": "replace@example.invalid",
  "maxSpendUsdCents": 0,
  "maxMinutes": 0,
  "stopOwner": "Replace Operator",
  "stateDirectory": "/private/pilot/state",
  "backupReference": "Replace Backup Record",
  "restoreReference": "Replace Restore Record",
  "inUse": {
    "cores": 0, "memory": 0, "public_ipv4": 0,
    "managed_kubernetes": 0, "routers": 0, "networks": 0
  }
}
```

Use lower-case GitHub names and a short lower-case cluster name starting with a letter. Use single-line names and references without surrounding whitespace. Git names can contain accents and apostrophes. Avoid angle brackets and Kubernetes variable expansion syntax. Set `stateDirectory` to the canonical absolute value of `$state` inside this mount. Reserve it for later authorized use. Record references to the source-encrypted off-host backup plan and the verified isolated restore exercise. Keep the recovery identity separate. Require a successful rehearsal with harmless data on the intended recovery path before a go. Verify the state directory is dedicated, private and recoverable. The tools only record these settings.

Set positive whole USD cents for the total pilot and positive whole minutes from the first billable creation. The stop owner must monitor time and actual spend, including disks, IPs, control plane, traffic, agent usage and teardown time. Agree on an early stop margin, alert and authorize a cleanup procedure before creation. These are **manual thresholds**. The autoscaler range limits its worker target. The server defaults to three concurrent runs per project. A positive project setting for `admission.maxConcurrentRuns` overrides that default. Inspect every pilot project and remove higher overrides before enabling dispatch. Neither caps billing, provides three guaranteed slots or prevents other projects from submitting work.

```bash
require_pilot_mount || exit 1
bun --no-env-file scripts/uks/pilot.ts prepare "$profile" "$kit"
```

This creates a new private directory after a local render. It refuses overwrites. Keep the original profile separately. Never use a generated record as the original. Review `operator.json`, `terraform.tfvars.json` and `kustomization.yaml`. The pilot pins us-chi1, dev-md, one STARTER-4xCPU-16GB group starting at two workers with bounds 2–3, a single image revision, Git author, Always run pulls and the existing project cap. Prepare a fresh directory for changes.

## Check prerequisites

Provide six separate private files under `$secrets` using an approved credential manager. Use nonempty single-line values for `upcloud-token`, `ghcr-pat`, `repo-pat`, `postgres-password`, `warren-api-token` and `claude-oauth-token`. A single LF or CRLF terminator is optional. Tokens must have no whitespace. Supply the original database password without URL escaping. The helper uses jq to encode it only in the Warren connection URL.

```bash
require_pilot_mount || exit 1
bun --no-env-file scripts/uks/pilot.ts check "$profile" "$kit" "$secrets"
```

This re-renders locally, compares every kit file with the supplied original and checks the file layout. It cannot validate credentials or the accuracy of the original. It does not load kubeconfig or OpenTofu state. Exit 2 indicates usage error. Exit 1 identifies the failed stage without printing input values.

### Optional read-only network preflight

Only run this with permission to contact the services. First confirm the current usage in `inUse` account-wide with the operator and inventory, including other zones. Confirm the three full SHA tags exist in the designated GHCR namespace. Building locally does not publish them. If absent, stop and obtain separate approval for a clean build, credential scan and publication. Use the full revision for `IMAGE_TAG`. Keep all private inputs away from build contexts.

```bash
require_pilot_mount || exit 1
bun --no-env-file scripts/uks/pilot.ts probe "$profile" "$kit" "$secrets"
```

This repeats the local checks. It sends the UpCloud bearer token only to [GET /1.3/account](https://developers.upcloud.com/1.3/3-accounts/). Required headroom above declared usage covers 12 cores, 49,152 MiB RAM, three public IPv4 addresses, one managed Kubernetes cluster, one router and one network. Verify current prices, storage quota, zone capacity, addresses, actual consumption and any additional resources separately.

The [GHCR pull check](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry) uses the specified GitHub login and a classic token with read:packages and package access. It requests pull tokens from `https://ghcr.io/token` and sends HEAD to the matching v2 manifest for each tag. Requests have a ten-second timeout and refuse redirects. Authenticated access requires HTTP 200 with a SHA-256 digest for all three. The anonymous checks must receive 401 or 403 at token or manifest for both `warren-agent` and `warren-workspace-init`. The [public server distribution](../.github/workflows/deploy-gke.yml) means `warren` may allow anonymous reads with the same digest. The report distinguishes public and restricted access. Inconclusive checks stop the procedure.

Even a zero exit gives **partial** evidence. Verify the remaining credentials, authorizations and recovery access separately. Record approved release digests and compare them again on real pulls. Tags can move. No test in preview makes these external requests.

## Handle dispatch outcomes

Record a durable logical work ID, project, coordinator, branch and submission time before dispatch. Save the returned run ID against that work immediately. Inspect Warren run history and the coordinator record before taking further action.

- A mapped HTTP 429 has `runtime_admission_rejected` and a positive Retry-After. The current wrapper exits nonzero with an error record and no header. It submits once. For a confirmed refusal, wait at least the server delay when available. Otherwise recheck capacity with the operator before a manual retry. Use increasing delays with jitter and a maximum of three authorized attempts within the deadline.
- A gateway timeout can hide a successful submission. The loopback test keeps the accepted run while the wrapper returns `gateway_timeout` with no run ID. Stop, reconcile by project, coordinator, branch, work ID and time, and attach the existing run. Escalate ambiguous matches. Resubmit only after confirming absence and authorization. Never retry on a transport error alone.

## Decision before spending

Open the PR as a draft. Apply `no-automerge` while it is still a draft and verify the label is present and GitHub auto-merge is disabled. Keep it in draft if either condition fails. Mark it ready only after these checks and recheck both safeguards on the final head. Keep the label until the owner explicitly authorizes merge.

Require the selected pair of complete independent GateReeve reviews, resolution of every blocker, passing CI, Docker build and UKS preview on the reviewed head. Publish the qualifying review summary to the PR and verify it there. Leave the PR ready and unmerged for the owner. Keep live prerequisites explicitly outstanding until verified.

**Stop for fresh approval before provisioning.** Bring the checked profile, inventory, pricing, backup and stop plan to that decision privately. After approval, use the following gates.

1. Use a single writer in the private state directory with a copy of the reviewed module's `*.tf`, lockfile and generated variables. Review the plan against the expected new inventory. Before and after changes, [encrypt the backup locally](uks-protected-storage.md#encrypt-a-backup-at-the-source) and transfer only ciphertext off-host with approval. Record revision, checksums and resource IDs. Never mix with example or existing state.
2. Verify the cluster context, control plane access and worker readiness. For this pilot use the private state directory for **every** OpenTofu command, including output, later plans and teardown. Skip the checkout-based state example in the general procedure. From the repository root set `state` to the approved absolute `stateDirectory` and run `tofu -chdir="$state" output -json addons | bun --no-env-file scripts/render-upcloud-addons.ts` with pipefail enabled. Compare the UUID with the new cluster and inspect the 2–3 bounds. Keep warm capacity and experimental runtimes off. Stage only the generated child as `deploy/k8s/overlays/upcloud-live/kustomization.yaml` in a dedicated deployment checkout. Recheck the render and use matching `GHCR_USER`, `GHCR_OWNER` and `WARREN_UKS_SECRETS`. Review the [live procedure](../deploy/upcloud/README.md#future-live-rollout) before any write.
3. Keep dispatch paused. Verify access restrictions, private pulls, storage, callbacks and [doctor checks](k8s-doctor.md). Exercise bounded synthetic load, drain and return to two workers. Stop on exposure, budget risk, failed health checks, stalled scaling or uncertain ownership. Require separate approval before any real job or capacity increase.
4. Capture a consistent database dump and data volume backup. Restore to an isolated target with dispatch and delivery disabled. Compare IDs, run history, files and checksums and record recovery time. Follow the [recovery and teardown checklist](uks-rehearsal.md#recovery-and-separately-authorized-teardown). Retain originals until recovery is proven. Reconcile all billable resources with the owner.
