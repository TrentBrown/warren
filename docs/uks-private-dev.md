# Private UKS development rehearsal

This profile prepares one new development installation for a synthetic workload. Keep it separate from existing installations and pilot kits. The helpers produce files and inspect fixtures offline. They do not build, push, provision, apply or dispatch. Stop before each live step until the operator has separate approval.

## Rehearse locally

Use a trusted clean revision, Git, the repository Bun version and installed dependencies. The extra policy check needs Python 3.11+ and `cel-python==0.5.0` in an isolated environment. Install dependencies before disconnecting. From the repository root, run the following in Bash.

```bash
set -eo pipefail
umask 077
work=$(mktemp -d)
example=deploy/upcloud/dev/example.txt
deploy/upcloud/dev/prepare.sh "$work/context"
bun --no-env-file scripts/uks/dev/render.ts < "$example" > "$work/locked.json"
bun --no-env-file scripts/uks/dev/render.ts --allow-one-synthetic --verified-shared-origin < "$example" > "$work/one.json"
bun --no-env-file scripts/uks/dev/render.ts --lock < "$example" > "$work/lock.json"
bun test scripts/uks/dev/dev.test.ts
bun --no-env-file scripts/uks/dev/rehearse.ts < "$example" | python3 deploy/upcloud/dev/check-policy.py
```

The example contains unusable digests and a sample API address. Keep real values, renders, infrastructure state and evidence private, outside Git and the build context. Check each exit code. Discard incomplete output. Expect a locked Kubernetes List and two small transitions containing only a Role and ResourceQuota. Never apply the rehearsal pod. Its callback bearer is a test value. The policy check decodes the constant JSON patch operations and evaluates validating CEL against a Warren-built pod with service account and DNS defaults. It does not type-check Kubernetes CEL object constructors. The opt-in flag here is only a simulation with unusable example images. It cannot prove API version support, admission ordering, network enforcement or actual image behavior.

## Prepare the four images

Review the archived commit and inspect the new context. It contains only selected paths from Git HEAD. Build only after separate approval on a clean isolated builder. Use the exported context for both Dockerfiles. Do not use the pilot push script. Record the source commit, base image resolutions, platform, build provenance, scans and resulting registry digests privately. Reject unexpected files, secrets in layers, credentials in image configuration and unverified signatures. Avoid mutable deployment tags. Verify node-level read-only access to each private manifest without pod pull Secrets.

Supply exactly five lines on stdin in the order of [the example](../deploy/upcloud/dev/example.txt). Use fully qualified registry names and distinct lower-case sha256 digests. The helper checks syntax and role names. Operators must verify the actual content of each digest.

1. `warren-dev` from the exported root Dockerfile. Check non-root `warren serve --help`, UI assets, migrations and the fixture.
2. `warren-workspace-init` from the exported `deploy/docker/Dockerfile.workspace-init`. Only the control image rewrites `fake://synthetic/fixture` to the absolute shared origin. No image contains a copy of the origin. Confirm matching main SHAs and a network-disabled standard `bun run workspace:init` clone as UID 1000.
3. `warren-synthetic` from the separate worker review. Require the exact approved synthetic artifact with `bun run agent:run`, UID 1000, no UID switch, no model harness invocation, no provider fallback, no external Git push and only run-scoped in-cluster callbacks. Verify it works with the standard seed mount and fixture. A provider-capable agent image is unacceptable even when renamed.
4. `postgres` from a verified PostgreSQL 17 Debian image with UID/GID 999, the standard init entrypoint and psql. Confirm a fresh bootstrap and a restart.
5. One private IPv4 address for the cluster API as the CNI sees it on TCP 443. Verify service translation before use. If translation requires a public destination, another port or broader access, stop.

## Preconditions for a future rollout

- Use [the dedicated inputs](../deploy/upcloud/dev/two-workers.tfvars) with a fresh private copy of the [UKS module](../deploy/upcloud/uks/main.tf), separate encrypted state, a unique name, nonoverlapping private subnet and an approved operator /32. Review the plan for one group of two workers with min, initial and max 2. No scaling, warmer, public application endpoint or pilot add-ons. Verify two Ready workers and monitor drift after creation and every change. The module ignores later count changes. Do not infer enforcement from the range.
- Require private management access over a trusted path and firewalls that deny public ingress to control plane and workers. The existing module alone does not establish that perimeter. Confirm actual node addresses, management filtering, DNS, no public routes to workloads, no ingress controllers publishing them, no extra grants or admission injectors. Stop on unexpected reachability or cost. Keep cluster DNS internal for these workloads, with external forwarding blocked. Require encrypted node disks and pod traffic, encrypted Kubernetes Secrets and no metadata access.
- Use a cluster with restricted Pod Security, enforced NetworkPolicy, object-count quotas and stable v1 mutating and validating admission policies with their admission controllers enabled. Verify isolated fresh namespaces `warren-dev` and `warren-dev-runs` and no collision with policies and bindings `warren-dev-synthetic` and `warren-dev-origin`. Do not adopt existing objects. Allow no other writers. Restrict access to Pod specs, logs, events and ConfigMaps because they can contain prompts and run-scoped tokens.
- Require a verified CSI StorageClass named `warren-encrypted-retain`. Inspect the driver and actual encryption policy, key custody, Retain reclaim policy, filesystem permissions, snapshot support and capacity. Require a new empty encrypted volume for each 10 GiB RWO claim. A class name alone proves nothing. Verify volume IDs and encryption with the storage operator before starting workloads. For delayed binding use a separately approved isolated validation procedure. Stop if evidence is unavailable.

## Prepare the shared fixture

Keep the profile locked unless the storage operator can provide one new encrypted retained POSIX filesystem shared across workers. Require atomic directory creation and rename, consistent reads and permissions across nodes, and no other tenants. Use the CSI driver's supported static sharing procedure. Prebind two distinct ReadWriteMany PVs named `warren-dev-fixture` and `warren-dev-runs-fixture` to the `fixture` claims in their respective namespaces. Both must refer to the same dedicated directory. The class is `warren-fixture-encrypted-retain`, with at least 1 GiB per claim. Do not use unrelated dynamic volumes, host paths, per-pod copies or pod network access to a file server.

On that fresh filesystem, use the approved storage setup procedure as UID/GID 1000 to run `sh deploy/upcloud/dev/fixture.sh /fixtures/warren.git` once from a clean checkout with no ambient Git configuration. The helper refuses an existing path. Verify a bare repository, main tracking only `synthetic-mode` with `success` plus LF, and `synthetic-worker/enabled` containing exactly `disposable` plus LF. This directory holds durable claims. Preserve it even after a crash. Ensure the share contains no other data. Use only this trusted synthetic image and project. The worker can write Git objects and refs, so retire the fixture on unexpected writes.

Warren and init see the share read-only. The synthetic agent needs read-write access. The mutating policy checks the sorted fourth init variable before changing its value from the fake URL to `/fixtures/warren.git`. It adds the shared volume and both mounts. The validating policy checks the resulting pod and rejects missing mutation. Keep the default runtime ID, the configured synthetic Git author, a fresh empty workspace per run and a distinct branch off main. Before opting in, verify both claim identities, mount flags, storage encryption and same-backend access with isolated clones as UID 1000 on separate workers. Verify a single atomic claim winner across retries, matching absolute fetch and push paths, local push and receipt visibility from an independent clone. Use disposable probe IDs. Confirm admission API support and type checking, binding scope and server dry-run mutation on a separate isolated policy fixture. If proof is unavailable, leave quota zero and creation revoked. The second flag records operator confirmation, it does not inspect storage.

## Install locked and verify

After authorization, render again with verified private inputs. Compare the diff. Apply the locked list in reviewed stages using explicit context and namespace checks. Separate the two Deployments until prerequisites pass. Start with namespaces, network policies, accounts, locked Role, quota, binding and admission resources. Verify policy compilation without warnings, binding to the run namespace, quota status and deny behavior. Check for conflicting additive policies and RBAC. No Secret, registry credential, provider key or shared OAuth token may exist in the run namespace. The standard builder's optional Secret references stay absent under a hard zero Secret quota.

Create the service, claim and bootstrap configuration objects. In the control namespace only, provision three fresh independent 64-character lower-case random hex values from protected files without trailing newlines. Use Secret `postgres-admin` key `password`, `warren-db` key `password` and `warren-access` key `token`. Do not pass values in command arguments or store generated Secret manifests. Start PostgreSQL first. Verify the warren database owner lacks superuser, create-role and create-database rights. Confirm authentication as the app role. Bootstrap runs only on an empty data directory. Stop on partial bootstrap. Start Warren, verify PostgreSQL migrations, `/data` and persistence across a restart. Check the effective environment without printing values. No SQLite fallback, provider configuration, public auth or scheduler.

For private operator access, grant only the necessary pod lookup and port-forward rights on Warren to an authorized operator. Use a short-lived session over the trusted cluster path. Set the verified context and Warren pod name privately.

```bash
kubectl --context "$context" -n warren-dev port-forward --address 127.0.0.1 "pod/$pod" 18080:8080
```

Use `http://127.0.0.1:18080` locally with token authentication. Check `/healthz` and verify `/whoami` rejects anonymous requests and accepts the operator token. Close the tunnel afterwards. Do not expose PostgreSQL, use a public proxy or grant pod execution to operators.

## Prove isolation before one synthetic run

Keep dispatch paused. Verify the Warren service account cannot create run pods, access Secrets, exec, modify RBAC or alter quotas. Confirm zero pod and Secret quota by negative server-side admission probes under controlled identities. Verify default deny for unrelated namespace clients, public ingress, metadata and external egress including providers. Confirm that only Warren reaches PostgreSQL and the private API, and only the expected DNS and callback paths exist for runs. Require independent network-policy evidence or equivalent isolated CNI probes before opening. Check quota accounting, policy binding and rejection reasons directly. A quota rejection does not prove image admission.

Register only `fake://synthetic/fixture` with base `main` on the fake forge. Do not change the project defaults, image or runtime class. Confirm the three Warren caps are 1. Zero would disable a cap. Check no outstanding work. After explicit approval, compare the installed baseline with the locked render and use only its matching `--allow-one-synthetic --verified-shared-origin` transition. Raise quota first, verify hard limits and used counts, then grant creation last. Keep dispatch paused through server dry-runs. Verify the standard synthetic pod passes and changes to identity, image, command, env, mounts and resource limits fail for the intended reasons. The resource ceiling is one pod including terminating objects, one CPU, 1 GiB memory and 2 GiB ephemeral storage. Check that a second pod cannot enter. If a probe fails, immediately relock.

Authorize just one synthetic dispatch separately. Verify the standard init, expected fixture commit, no mounted API token, no provider access, scoped callbacks to `http://warren.warren-dev.svc.cluster.local:8080` and terminal state. Check the persisted claim under `synthetic-worker/<run ID>`, exactly one local commit ahead of main, and `synthetic-receipt.txt` containing `completed <run ID>` plus LF directly in the bare repository. Do not delete claims or recycle a run ID. The quota bounds concurrency, not cumulative jobs. Apply `--lock` as soon as the pod exists, revoking create first. Check the API denies new creation and the quota returns to zero. Relocking does not evict the active pod. Drain or cancel it explicitly, check cleanup of pods and seeds and resolve uncertain outcomes before retrying.

## Backup, restore and rollback

1. Before accepting state, rehearse recovery in a separate isolated installation. Lock and drain. Stop Warren writes and confirm no other writers. Record image and schema versions, claim identities and a common recovery point.
2. Take a custom-format `pg_dump` of the warren database as its owner. Snapshot the shared fixture including its claim directory and refs, snapshot the Warren volume and take a cold database snapshot after clean PostgreSQL shutdown. Encrypt backups and metadata with separately recoverable keys, store off-cluster with restricted access and retention, and verify checksums. Protect secret recovery separately.
3. Restore the matching share, claims and receipts to a fresh isolated pair of mounts. Restore the matched Warren data to a fresh encrypted claim. Bootstrap a fresh database with new credentials and restore the logical dump with `pg_restore --exit-on-error --no-owner` as the app owner. Keep the original installation stopped. Verify role privileges, schema, row counts, fixture SHA, files, token rotation and database connectivity with the same images. Check that no jobs resume. Repeat the locked isolation probes and record recovery time and data loss against the operator's targets.
4. On failure, keep dispatch locked, stop the new instance and preserve evidence. Return only to a known compatible matched data and image set. Do not downgrade across migrations in place. Retain volumes, snapshots and keys until explicit disposal approval. Review ongoing charges and teardown separately.
