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
bun --no-env-file scripts/uks/dev/render.ts --allow-one-synthetic --verified-retained-origin < "$example" > "$work/one.json"
bun --no-env-file scripts/uks/dev/render.ts --lock < "$example" > "$work/lock.json"
bun test scripts/uks/dev
bun --no-env-file scripts/uks/dev/rehearse.ts < "$example" | python3 deploy/upcloud/dev/check-policy.py
```

The example contains unusable digests and a sample API address. Keep real values, renders, infrastructure state and evidence private, outside Git and the build context. Check each exit code. Discard incomplete output. Expect a locked Kubernetes List and two small transitions containing only a Role and ResourceQuota. Never apply the rehearsal pod. Its callback bearer is a test value. The policy check decodes the constant JSON patch operations and evaluates validating CEL against a Warren-built pod with service account and DNS defaults. It does not type-check Kubernetes CEL object constructors. The opt-in flag here is only a simulation with unusable example images. It cannot prove API version support, admission ordering, network enforcement or actual image behavior.

## Prepare the four images

Review the archived commit and inspect the new context. It contains only selected paths from Git HEAD. Build only after separate approval on a clean isolated builder. Use the exported context for both Dockerfiles. Do not use the pilot push script. Record the source commit, base image resolutions, platform, build provenance, scans and resulting registry digests privately. Reject unexpected files, secrets in layers, credentials in image configuration and unverified signatures. Avoid mutable deployment tags. Verify node-level read-only access to each private manifest without pod pull Secrets.

Supply exactly five lines on stdin in the order of [the example](../deploy/upcloud/dev/example.txt). Use fully qualified registry names and distinct lower-case sha256 digests. The helper checks syntax and role names. Operators must verify the actual content of each digest.

1. `warren-dev` from the exported root Dockerfile. Check non-root `warren serve --help`, UI assets, migrations and the fixture.
2. `warren-workspace-init` from the exported `deploy/docker/Dockerfile.workspace-init`. Only the control image resolves `fake://synthetic/fixture` to a read-only, root-owned local main seed without a worker marker. Record its SHA independently from the verified image. The standard init and agent use the separate retained volume. Confirm matching main SHAs and a network-disabled standard `bun run workspace:init` clone as UID 1000.
3. `warren-synthetic` from the separate worker review. Require the exact approved synthetic artifact with `bun run agent:run`, UID 1000, no UID switch, no model harness invocation, no provider fallback, no external Git push and only run-scoped in-cluster callbacks. Verify it works with the standard seed mount and fixture. A provider-capable agent image is unacceptable even when renamed.
4. `postgres` from a verified PostgreSQL 17 Debian image with UID/GID 999, the standard init entrypoint and psql. Confirm a fresh bootstrap and a restart.
5. One private IPv4 address for the cluster API as the CNI sees it on TCP 443. Verify service translation before use. If translation requires a public destination, another port or broader access, stop.

## Preconditions for a future rollout

- Use [the dedicated inputs](../deploy/upcloud/dev/two-workers.tfvars) with a fresh private copy of the [UKS module](../deploy/upcloud/uks/main.tf), separate encrypted state, a unique name, nonoverlapping private subnet and an approved operator /32. Review the plan for one group of two workers with min, initial and max 2. No scaling, warmer, public application endpoint or pilot add-ons. Verify two Ready workers and monitor drift after creation and every change. The module ignores later count changes. Do not infer enforcement from the range.
- Require private management access over a trusted path and firewalls that deny public ingress to control plane and workers. The existing module alone does not establish that perimeter. Confirm actual node addresses, management filtering, DNS, no public routes to workloads, no ingress controllers publishing them, no extra grants or admission injectors. Stop on unexpected reachability or cost. Keep cluster DNS internal for these workloads, with external forwarding blocked. Require encrypted node disks and pod traffic, encrypted Kubernetes Secrets and no metadata access.
- Use a cluster with restricted Pod Security, enforced NetworkPolicy, object-count quotas and stable v1 mutating and validating admission policies with their admission controllers enabled. Verify isolated fresh namespaces `warren-dev` and `warren-dev-runs` and no collision with policies and bindings `warren-dev-synthetic` and `warren-dev-origin`. Do not adopt existing objects. Allow no other writers. Restrict access to Pod specs, logs, events and ConfigMaps because they can contain prompts and run-scoped tokens.
- Require a verified CSI StorageClass named `warren-encrypted-retain`. Inspect the driver and actual encryption policy, key custody, Retain reclaim policy, filesystem permissions, snapshot support and capacity. Require a new empty encrypted volume for each 10 GiB ReadWriteOnce (RWO) claim. Verify encryption and the actual Retain reclaim policy separately for Warren, PostgreSQL and the fixture before use. A class name alone proves nothing. Verify volume IDs and encryption with the storage operator before starting workloads. For delayed binding use a separately approved isolated validation procedure. Stop if evidence is unavailable.

## Prepare one retained run fixture

Use the approved storage procedure to seed one isolated volume offline before binding it. Require atomic directory creation, coherent file operations and a safe way to inspect a detached read-only copy. Prebind the encrypted, retained PV `warren-dev-runs-fixture` in class `warren-encrypted-retain` to claim `fixture` in `warren-dev-runs`. Check the UID, filesystem identity and volume handle against the installation record before every attempt. Never replace it with an empty claim. RWO alone can allow several pods on a node. Keep the quota, RBAC and admission checks. Require confirmed release and detach before moving between workers. Fence a lost node before reattachment. Do not force detach or launch maintenance pods in the run namespace.

On the new filesystem run `sh deploy/upcloud/dev/fixture.sh /fixtures/warren.git` once as UID/GID 1000 from the same clean revision, with an empty Git environment. It refuses an existing path. Check a bare repository, main with the recorded image SHA, only the tracked root file `synthetic-mode` containing `success` plus LF, and `synthetic-worker/enabled` containing exactly `disposable` plus LF. Keep the directory and claims even after crashes. Use only this trusted synthetic image and project. Retire the volume on unexpected writes.

The mutating policy checks the fourth sorted init variable before replacing the fake URL with `/fixtures/warren.git`. It mounts the same volume read-only for standard init and writable for the worker. The validating policy rejects missing mutation. Require a fresh empty workspace on every attempt, default runtime ID, the test Git author, UID/GID 1000 and a distinct branch off main. Exercise sequential clones as UID 1000 on both workers using a separate disposable policy and storage fixture. Check matching absolute fetch and push paths, atomic claim refusal on retry, local push and detached receipt verification. Confirm admission API support, CEL type checking, binding scope and server dry-run mutation. The second flag records operator confirmation only. Leave the quota at zero and creation revoked unless every check passes.

Control mounts no run volume. Automatic PRs are disabled. Limit use to one manual synthetic success case with no mirror inputs, plans, previews, governed delivery or other downstream consumers of run branches. In-pod finalize pushes and posts its result. The optional control fetch for outcome facts cannot read the run branch, so expect unknown base SHA and diff totals. If those facts or control access to pushed refs are needed, keep this profile locked. The offline test uses the actual clone, standard init, scoped loopback callback, finalize and reap paths with a temporary repository, an in-memory database and a simulated Kubernetes API. It substitutes a test receipt commit for the separate worker artifact. Verify the real image contract before rollout.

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

Register only `fake://synthetic/fixture` with base `main` on the fake forge. Do not change the project defaults, image or runtime class. Confirm the three Warren caps are 1. Zero would disable a cap. Check no outstanding work. After explicit approval, compare the installed baseline with the locked render and use only its matching `--allow-one-synthetic --verified-retained-origin` transition. Raise quota first, verify hard limits and used counts, then grant creation last. Keep dispatch paused through server dry-runs. Verify the standard synthetic pod passes and changes to identity, image, command, env, mounts and resource limits fail for the intended reasons. The resource ceiling is one pod including terminating objects, one CPU, 1 GiB memory and 2 GiB ephemeral storage. Check that a second pod cannot enter. If a probe fails, immediately relock.

Authorize just one synthetic dispatch separately. Apply `--lock` as soon as the pod exists, revoking create first. Confirm the API denies another pod and quota returns to zero. Quota limits concurrency and relocking does not evict the running pod. Verify standard init, expected main SHA, no API token mount or provider access and scoped callbacks to `http://warren.warren-dev.svc.cluster.local:8080`. Require successful finalize and reap, one commit ahead and no PR. Drain or cancel explicitly. Check pod and seed cleanup, confirm writer release and volume detach, and preserve the run ID and branch reported by Warren.

From a clean environment as the fixture owner on a read-only detached copy, supply the absolute bare repository path, that run ID and branch, and the independently recorded image SHA.

```bash
bash deploy/upcloud/dev/verify-receipt.sh "$bare" "$run_id" "$branch" "$main_sha"
```

Require exit zero and record the returned commit privately. This checks the marker, persistent claim under `synthetic-worker/<run ID>`, unchanged main, sole parent and the pushed branch’s tracked root `synthetic-receipt.txt` containing exactly UTF-8 `completed`, one ASCII space, that ID and one LF. Stop on missing evidence, failed callbacks, unknown state or a mismatch. Do not delete claims or recycle run IDs. Resolve uncertain outcomes before another separately approved attempt.

## Backup, restore and rollback

1. Before accepting state, rehearse recovery in a separate isolated installation. Lock and drain. Stop Warren writes and confirm no other writers. Record image and schema versions, claim identities and a common recovery point.
2. Take a custom-format `pg_dump` of the warren database as its owner. Snapshot the detached run fixture including its claim directory and refs, snapshot the Warren volume and take a cold database snapshot after clean PostgreSQL shutdown. Encrypt backups and metadata with separately recoverable keys, store off-cluster with restricted access and retention, and verify checksums. Protect secret recovery separately.
3. Restore the matching run volume with claims and receipts to one fresh isolated volume. Repeat detached receipt checks before binding. Restore the matched Warren data to a fresh encrypted claim. Bootstrap a fresh database with new credentials and restore the logical dump with `pg_restore --exit-on-error --no-owner` as the app owner. Keep the original installation stopped. Verify role privileges, schema, row counts, fixture SHA, files, token rotation and database connectivity with the same images. Check that no jobs resume. Repeat the locked isolation probes and record recovery time and data loss against the operator's targets.
4. On failure, keep dispatch locked, stop the new instance and preserve evidence. Return only to a known compatible matched data and image set. Do not downgrade across migrations in place. Retain volumes, snapshots and keys until explicit disposal approval. Review ongoing charges and teardown separately.
