# Qualifying a disposable Codex executor

The [qualification command](../scripts/uks/agents/qualification/qualify.py) drives a single deterministic task through the [Warren controller](uks-codex-controller.md). It uses the Codex 0.177.1 app-server and a separate codex-exec-server executable and a loopback scripted Responses fixture. It does not contact a model, use a provider account or change T3. Never expose this command as a model tool. The fixture is the only approved workload here.

## What is tested

The host creates a synthetic Git repository, reserves one ledger slot and attaches the direct client. A fresh Bubblewrap namespace contains the app, a blank home, no network route off loopback and no checkout. Local Codex environments are disabled. The host pins the worker UID and /work/A on thread and turn creation. A single private socket links the app to a bounded exec stream. The random per-run capability goes to the app through stdin. The worker receives the digest. The fixed script uses external sandbox mode and preapproved tools inside the isolated worker. This would be inappropriate for arbitrary prompts or repositories.

The script correlates four call IDs with actual tool responses. It checks the initial page in a shell, patches the button through apply_patch, checks the file hash and runs Playwright. The worker serves only the exact edited HTML on a fresh loopback HTTP port. Chromium checks the response bytes, reads the button label, clicks the button and verifies the resulting text. Each browser run uses a new profile, refuses other requests and leaves no screenshots or traces. The first proof uses the fresh tool call ID and the second uses an independent random challenge. Both require the same worker identity. These checks assume a trusted worker.

The independent check starts after turn completion, client detachment, forwarding shutdown and a successful serving command exit. A new command on the worker checks the complete file map and modes, reruns the hash and browser checks and requires an unchanged snapshot. The controller computes the expected Git tree. After verified termination and removal, the existing release flag supplies the CLOSED and RELEASE decisions for this assignment. The host checks the pinned source and clean checkout at both decisions. The controller checks cancellation immediately before creating a new local result branch and verifies the commit, sole parent and tree against Git. The command never pushes.

## Browser boundary

Every worker image includes Playwright and Chromium. For this fixed, trusted exercise only, Chromium runs with its internal sandbox disabled. Browser processes share the worker's permissions and can access the synthetic workspace. Keep model credentials, secrets, arbitrary repositories, untrusted pages and user prompts out of this execution path. Keep the container non-root with a read-only root, dropped capabilities, no privilege escalation and external networking blocked. UKS uses RuntimeDefault. There is no extra browser Pod, host browser fallback or custom node profile.

The operator must accept this boundary and the checked local release with `--confirm-synthetic-release` for each invocation. The callable host requires `Approval(consent=True, confirm=callback)`. A profile alone cannot grant consent.

## Local rehearsal

Use a trusted Linux controller with Bubblewrap, Git, Bun, Python 3.11+, frozen Warren dependencies and the native Codex CLI binary at version 0.177.1. The local operator needs access to a local Docker daemon through the trusted PATH. The host launches Docker with a clean environment and never mounts its socket in the worker. Keep the private state directory outside projects, mode 0700, on a local filesystem supporting file locks and SQLite. Use one ledger root per controller.

Prepare a trusted combined Linux amd64 base with Python 3.11+ at /usr/bin/python3, Bash, coreutils, grep, Node, playwright-core under /opt/node_modules and CHROME_BIN pointing to the matching headless shell. Install the standalone [0.177.1 release](https://github.com/openai/codex/releases/tag/rust-v0.177.1) codex-exec-server-x86_64-unknown-linux-musl on PATH. The [worker](../scripts/uks/agents/qualification/worker.py) pins its SHA-256 and version at build and startup. Keep the full CLI out of the image. Use a private, already available base with verified provenance. The staging command creates a new build directory containing only the [Dockerfile](../scripts/uks/agents/qualification/Dockerfile) and required files.

```sh
set -eu
q=scripts/uks/agents/qualification
bun test scripts/uks/agents/
sh "$q/rehearse.sh" "$QUALIFIED_BASE" "$BASE_ID" "$PRIVATE_STATE" "$CODEX_BINARY" \
  --confirm-synthetic-release
```

Use a trusted, already loaded local tag for QUALIFIED_BASE and its independently verified full Docker image ID for BASE_ID. Keep the tag stable throughout. The rehearsal checks the base ID before and after building, stages this checkout, runs the recipe without layer cache or build networking and passes only the resulting image ID to the host. Retain the reported image ID with the receipt. A run against an older image alone cannot qualify a new recipe.

Use the actual native binary for CODEX_BINARY. Local mode requires the full immutable image ID. The worker runs with no network beyond loopback, one CPU, 2 GiB RAM, temporary memory filesystems and no host project mounts. The controller checks the container ID, image, job name, worker identity and restart count and confirms removal. This exercises the worker image and delivery path locally. It cannot establish UKS admission, private pulls or CNI enforcement.

The host requires an exact successful Codex 0.177.1 result for each tool. It checks the source at both decisions, after Git commit preparation just before the final cancellation check, and again after reading the new branch before recording delivery. Keep the fixture private and free of other writers. An external write concurrent with Git ref creation may leave a branch that requires manual reconciliation.

## Local pull admission trial

The ordinary UKS CLI continues to reject pull references. The controller can construct [RestrictedRemote](../scripts/uks/agents/qualification/restricted.py) with the same private ledger passed to qualification, a trusted owner peer and a reader verification callback. This is an explicit library interface. There is no installed owner or command-line switch for it. Only use a separately protected owner with its own identity, fixed Secret name and authenticated private channel. Never pass a reader token into the driver or worker. All projects sharing this namespace must use the same durable controller ledger and a single owner. Separate ledgers cannot fence each other.

The [registry policy](../scripts/uks/agents/qualification/registry_inventory.py) pins the original eight-package file by its SHA-256. Existing jobs may see exactly those eight or those eight plus the approved private, unlinked qualification package. The qualification callback must authenticate the dedicated read-only account, require qualification mode, verify every manifest digest and return the exact pinned worker reference. Run it before each assignment. Stage compatible checks on every consumer before granting the ninth package. Roll back the package grant before restoring eight-only checks.

The controller is responsible for binding the callback to the authenticated reader check. The adapter can compare its return value with the pinned image, but that comparison cannot prove who fetched the metadata. Keep the callback and the owner channel outside worker control. Live use requires independent verification of that binding. A test callback that returns a constant is only suitable for offline tests.

Save the return value of `qualify` as the operator report. For both remote routes it includes the image reference and the four operator attestations under `operator_checks`. These describe the approved profile. They do not independently establish a node pull or network enforcement. The assignment ledger retains the Git result separately.

The [owner transport](../scripts/uks/agents/qualification/owner_transport.py) is for the owner process only. It requires an immutable, single-key Docker configuration bound to this job, verifies the response and checks the same UID on readback. The driver submits a single imagePullSecrets reference. The owner needs create plus named get and delete access. The driver has no Secret privileges. Admission must prevent name reuse, alternate access paths and mutations. A Pod references a Secret by name and cannot enforce the Secret UID itself.

Run `bun test scripts/uks/agents/codex.test.ts` on Linux to exercise the offline controller and [admission rules](../scripts/uks/agents/qualification/pull_admission.py). The synthetic transport uses an in-memory Secret for registry.invalid. The isolated API lab uses separate test client certificates and a separate helper process. Its test identities, credentials and local files are unsuitable for a deployment.

Before Git delivery the controller requires verified Pod removal, a deletion receipt for the original Secret UID and confirmation of absence. An empty kubectl lookup requires a second lookup against the pinned API with an exact core/v1 Pod NotFound response for this job. An ambiguous create or cleanup leaves capacity reserved for reconciliation. Never adopt a replacement or delete by name alone.

### Disposable API server

On Linux with bubblewrap, OpenSSL, iproute2 and preverified Kubernetes 1.36.4 binaries, run the [offline API test](../scripts/uks/agents/qualification/offline/run.sh) from the repository root. LAB_BIN must contain kube-apiserver, kube-controller-manager and etcd (tested with 3.6.5). KUBECTL is an absolute path to the client binary.

```sh
bash scripts/uks/agents/qualification/offline/run.sh "$LAB_BIN" "$KUBECTL"
```

The lab creates temporary certificates, an empty database and synthetic roles on a private loopback network. There is no scheduler or kubelet. It generates native CEL policies from the lab API schema and the synthetic assignment, checks binding enforcement, tests defaulted objects and mutations, and requires UID-preconditioned removal. For valid exec requests the expected end point is an unscheduled Pod error after admission. This test cannot execute a command or pull an image.

The [trial journal](../scripts/uks/agents/qualification/pull_recovery.py) records intent before each creation and deletion boundary. After a restart, cleanup may retire the matching Secret when Pod submission never began or Pod removal was durably verified. An ambiguous operation keeps the reservation. Recovery cannot reopen a worker or publish a result. It leaves the account check pending.

Keep the policies confined to this lab. CEL checks the UID format on exec while Warren checks the actual worker identity. A Pod refers to a Secret by name. Kubernetes cannot pin that reference to a Secret UID. The lab checks cross-project exclusion after reopening the ledger, stale deletion and pre-submit cleanup. It trusts its single owner to prevent reuse. Live use still needs exclusive ownership, durable fencing across processes, quota and access decisions, verified private pulls and network enforcement.

## UKS operator prerequisites

Real UKS qualification requires separate approval. Use a dedicated pre-provisioned private environment. Verify image rights, scan results, signature, private digest and node pulls for the combined worker. Keep pull authorization outside the Pod. Previous review-worker access does not cover this image or namespace. Use one disposable Pod per assignment and one active assignment at a time. The worker requests one CPU and 2 GiB of memory.

Warren [validates each Pod response](../scripts/uks/agents/qualification/pod_response.py) from creation through deletion for both worker profiles. A conflicting reply blocks delivery even if a later read looks clean. An unscheduled Pod must be Pending with no evidence of execution. After binding, the executor can run while readiness is still false. Warren waits for readiness before exec.

Warren checks the Pod and each condition for an observed generation within the object's generation. Missing and zero values are unspecified. A lagging observation during deletion is valid. Condition types must be unique and their status must be `True`, `False` or `Unknown`. To run a command the executor must report ready and any supplied `Ready`, `ContainersReady` and `PodScheduled` conditions must be true. A temporary disagreement can clear within the existing wait. At exit the executor must report unready, both readiness conditions must be false if present, and any supplied `PodScheduled` must still be true. Conflicting exit evidence leaves the slot reserved for recovery. A consistent failed exit allows verified removal without Git delivery.

Reject any node assignment in the Pod creation response. Pin the first scheduler binding and executor container ID across all later reads. Require a consistent Completed termination reason and zero exit code and signal for delivery. After the UID-bound delete only, accept the Kubernetes deletion generation increment when accompanied by a deletion timestamp and grace period. All other pod checks still apply. Require a dedicated warren-qualification namespace with restricted admission for the approved image with the exact [manifest](../scripts/uks/agents/qualification/qualification_profile.py), a quota for exactly one worker, no other actors or workloads, no exec logging or mutation, strict supplemental groups and Pod generation reporting. Require trusted node and cluster operators and effective deny-all ingress and egress for the entire lifetime. Verify CNI enforcement independently before running. Prevent policy changes and additional grants at admission. The driver samples the namespace policy list at admission and identity checks, requiring one deny-all policy selecting every Pod. This cannot prove continuous enforcement or exclude external cluster policy. Refuse if uncertain. No direct provider egress is needed.

### Operator profile

Use a dedicated operator with narrowly scoped Pod create/get/delete and exec and NetworkPolicy list access. Supply an absolute operator-owned private JSON kubeconfig with one context, cluster and user, pinned HTTPS server and embedded CA, inline client certificate and key or a token, and no plugins. Protect the entire path from replacement. Keep the single profile and credentials outside repositories. Set each field only after verification. The example prevents execution.

```json
{
  "enabled": false,
  "context": "verified-uks",
  "kubeconfig": "/private/operator/config.json",
  "sha256": "replace-with-kubeconfig-digest",
  "image": "ghcr.io/owner/qualified-worker@sha256:replace",
  "verified": {
    "signed_private_image": false,
    "node_pull_verified": false,
    "restricted_admission": false,
    "continuous_cni_isolation": false
  }
}
```

Run on a trusted controller with kubectl supporting stdin EOF and UID-preconditioned raw deletion.

```sh
python3 -IB scripts/uks/agents/qualification/qualify.py \
  --state "$PRIVATE_STATE" --codex "$CODEX_BINARY" \
  --uks-profile "$PRIVATE_PROFILE" --confirm-synthetic-release
```

## Evidence and failure handling

Retain the mode, job, consent, worker UID, image, four ordered tool call IDs, closure and browser outcomes, decisions, check exit, Git base, result commit, branch, tree and ordered events. Confirm the branch in the printed disposable fixture has the expected parent and tree and that main is unchanged. Require completed, detached, checked, removed and delivered in order. Keep evidence of signature, private pulls, admission and effective continuous network isolation linked to the same live assignment, UID and digest. Keep offline fault-test evidence separate. Never retain raw traffic, account material or browser data.

If the run fails, stop launching work and inspect the private ledger using the [controller history command](uks-codex-controller.md) with project qualification and the printed fixture path. Keep the original worker identity. For local runs compare the job name, full container ID, image and worker UID with Docker records. For UKS check the creation response and audit evidence. Reject restarts and replacements. Only a successful terminal state followed by confirmed removal permits delivery. The UKS deadline is 600 seconds. A deadline or an absent Pod alone cannot establish cleanup.

If the independent check fails before approval and this same run verifies and records removal, the operator closes the assignment as failed or cancelled and releases its slot. The account check remains pending. No result is published. This does not authorize automatic crash recovery or a retry.

Retain uncertain reservations for operator reconciliation. Never adopt or delete a worker by name alone. Resolve outstanding account checks and incomplete deletion through the controller recovery contract. A lost write or interrupted turn must never be retried automatically. A crash during publication can leave a branch without a complete ledger result. Preserve that branch and compare Git and ledger evidence manually. Never republish or overwrite it. Use a new assignment for another attempt.

## Evidence from the supervised exercise

See the [scripted UKS result](uks-codex-qualification-result.md) for the verified assignment, fixture-specific network exception and separate offline checks. The one-use deployment is retired. Its exception cannot be used to set the continuous isolation flag in the ordinary profile.
