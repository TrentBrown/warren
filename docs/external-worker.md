# One external Kubernetes fixture from a local Warren

**Offline integration only.** Keep one Warren server, console, database, history, forge and local provider. The Kubernetes side contains a disposable job. Do not install Warren, its database or the [separate in-cluster profile](uks-private-dev.md) there. This feature provides no general remote agent execution, real repository access, model sign-in, PR delivery, ingress or auto-scaling.

See [one synthetic worker](relay-worker.md) for the separate opt-in worker profile on an isolated persistent relay.

The combined profile below is for direct connections only, including direct APIs on port 16443. For SSH transport use the [isolated relay profile](relay-host.md) instead. Relay rehearsal accepts only a named read and a disposable return. It cannot dispatch or reconcile a worker.

## Rehearse locally

With the pinned Bun release, Git, Bash, OpenSSL and the locked root and UI dependencies installed, run these checks on Linux.

```sh
bun test scripts/synthetic-worker scripts/uks/remote
bun run check:ui-visual --build
```

The integration suite uses a local database, test credentials, disposable Git origins, a loopback TLS listener, the production init and [synthetic worker](../scripts/synthetic-worker/README.md) commands and a substitute for pod scheduling and storage. A separate HTTPS stub exercises the production API client. No kubeconfig, operator account, DNS or image pull is needed. Tests map the mounted paths to temporary directories, substitute loopback for the private callback address and bound waits during cancellation. The console test uses a stubbed grant and checks the submitted fields and failure message.

## Request and ownership

Leave `WARREN_REMOTE_WORKER_PROFILE` unset. This is the default and creates no additional listener or client. Normal dispatch uses the existing provider. With the local default, an authenticated operator can also specify `"placement":"local"` on the ordinary request. Existing global Docker and Kubernetes modes cannot load the external profile.

After separate qualification and explicit admission, the operator sees a dedicated **Run Kubernetes fixture** action in Dispatch. It submits only the following two fields to `POST /runs`. Substitute the authorized ID shown in the operator-only `remoteFixture` field of `GET /instance`.

```json
{"placement":"kubernetes","runId":"run_0123456789ab"}
```

This is a projectless batch run. The configured ID is a single-use grant and a permanent idempotency key, independent of the ordinary request cache. The first insert owns submission. The HTTP response identifies that record even when creation is uncertain. A replay while open returns the existing record. A locked request fails. No project, prompt, seed, model, forge call, automatic retry or ordinary continuation is allowed. The server stores a dedicated worker ID and descriptor on the existing row, leaving both local handles empty. Deleting a project cannot remove that record.

Read `GET /runs/:id` and the ordinary event stream. The server polls every two seconds when idle. The run stays queued until the verified pod reports Running or the API explicitly refuses creation. The detail page tracks the observed pod phase, latest CPU and memory sample and confirmed cleanup separately. A restart without the matching profile records the interruption and clears stale measurements. Use `worker.phase` for the actual observed phase, including Pending. Only synthetic start and commit log messages enter the stream. `worker.resources` shows current agent CPU and memory in Kubernetes units when reported. Null usage means unavailable, including a missing metrics service. Short jobs may finish between samples. A terminal pod without an accepted result fails. A missing live pod, unavailable API or identity mismatch is unresolved.

`POST /runs/:id/cancel` checks for an already finished pod before cancelling. A known failure takes precedence. If the API is unavailable, preserve the cancellation locally and retry guarded cleanup. Once Warren records a successful exit for a push, cancellation conflicts until finalization settles, even if the worker never receives the reply. The server persists the exit and stable attempt before returning intent, and commits a conditional terminal result before acknowledging it. A successful report requires exit zero, a clean single-commit push on the expected branch, a count against main and successful push and count stages. Final progress and resource sampling precede the terminal state. Terminal callbacks are refused. An acknowledgement lost after commit does not authorize a retry. Reported success still needs independent inspection.

The operator lifecycle stream emits `worker_state` when the durable row is inserted or changes state. A queued notification confirms the grant record only. The separate `worker_removed` event confirms removal of an observed pod. A settled refusal emits `worker_state` because no pod was removed. The stream has no replay. The console refreshes its shared counts across reconnects.

Only the observed UID may be deleted. A terminal row with null `reapedAt` still needs cleanup. Keep the profile available with admission off. The server retries guarded deletion and records removal only after an authenticated named NotFound following a known UID. This does not prove storage detach.

### When creation fails

Every submission consumes its ID. Relock admission and keep the matching profile available. Warren never repeats the create request.

- A Kubernetes v1 failure Status matching the pod request with HTTP 403 (Forbidden) or 422 (Invalid) records a failed run with `spawn_failed`. The controller saves the refusal before checking the named pod. Only an authenticated NotFound for that pod sets `reapedAt` and permits another grant. The console then shows **No pod created**. Correct the policy or template and obtain a fresh approved ID.
- While the lookup is unavailable or a pod exists, keep admission closed. Warren retries the lookup after restart with the same profile. It never adopts or deletes a pod following a refusal.
- A timeout, lost response, conflict, unrecognized error or old uncertain submission stays unresolved even after a NotFound. Follow the audit procedure below. A missing pod alone cannot prove that no work ran.

## Prepare a private profile offline

The profile is a strict JSON file outside the checkout, agent-readable mounts and project tree. Keep it server-only with restrictive permissions. Use one server writer. Configure token authentication and the local runtime. Use a private route and host firewall to isolate TCP 8443 from the ordinary API and console. Bind the latter to loopback or an operator-only network. No public forwarding or generic reverse proxy. An invalid profile rejects startup. Removing it disables recovery as well as admission.

| Field | Required value |
|---|---|
| `contract` | The public workload contract described below, embedded as an object |
| `apiIp`, `apiPort`, `apiCa` | Private IPv4 literal distinct from the callback host, integer HTTPS port and dedicated Kubernetes CA certificate in PEM. The API must present a matching IP SAN |
| `apiToken` | Expiring external-controller service account bearer obtained out of band with no additional permissions. Rotate and reload before expiry |
| `cert`, `key` | Listener PEM certificate chain with the private callback IP SAN and corresponding private key |
| `signingKey` | Independent random 32-byte secret encoded as 64 lowercase hex characters. Preserve through drain |
| `admit` | Omit or set false for recovery only. True requires separate approval for this ID |

The contract contains exactly `runId` (fresh Warren run ID), `base` (independently recorded 40-character lowercase main SHA), `callbackIp` (private IPv4), `callbackCa` (a dedicated public PEM CA distinct from the API CA), `init` and `worker`. Use distinct private registry digest references ending in `/warren-workspace-init@sha256:<64 lowercase hex>` and `/warren-synthetic@sha256:<64 lowercase hex>`. Build only from reviewed sources using the standard workspace-init recipe and the synthetic recipe. Verify signatures, commands, UID 1000 and platform. No anonymous pulls. Require authenticated read-only node pulls outside the workload namespace. If nodes require a pod pull Secret, stay locked pending redesign.

Render only the contract object from a private input file. Never pass the whole server profile. These commands emit JSON locally and apply nothing.

```sh
bun scripts/uks/remote/render.ts < "$CONTRACT"
bun scripts/uks/remote/render.ts --lock < "$CONTRACT"
bun scripts/uks/remote/render.ts --allow-one-verified-fixture < "$CONTRACT"
```

The default emits the full locked profile. The flags emit only quota and Role transitions for the already verified profile. The named Role restricts get and delete, logs and measured usage. Admission restricts creation to the matching account and template. Quota counts terminating pods too. The role cannot read Secrets, exec, attach, list pods or provision storage. The default pod account receives no token. Protect pod reads, audit logs, admission services and nodes as sensitive. The only credential in the pod is a run-bound bearer in the trusted worker's environment. The initializer and child never receive it. The HTTPS callback listener accepts only that live run's GET inbox (empty), GET finalize-intent with agent exit, and bounded JSON POST finalize-result. It has no operator routes, credential mint, steering, salvage or UI.

## Qualification still pending

Obtain separate authorization for each live environment, artifacts, limits, rollback, cost and cleanup before proceeding. No live steps were performed by the offline suite.

1. Verify backup and isolated restore of the server and database. Check identity, TLS chains, IP SAN, clock, routes and firewall both ways. Deny access from workers to the general server, console, database, DNS, API, metadata and arbitrary external destinations. Verify the callback network policy against the actual address after routing. Check tampered, expired and cross-run tokens fail. Stop if enforcement or private connectivity is uncertain.
2. Verify the fresh namespace, all effective writers, restricted Pod Security, admission support, binding, zero warnings, deny-on-error and absence of additive policies. Check locked refusal, approved template acceptance under a separately authorized temporary opening, and denial of wrong identity, image, env, service account, alternate commands, volume, elevated privileges and second pods. Verify authenticated cold pulls on each eligible node and denied unapproved images. Relock immediately.
3. Prebind the named dedicated encrypted retained 10 GiB RWO volume and class from the render. Independently verify actual encryption and Retain behavior. Seed only disposable data as UID 1000. The bare repository at `/fixtures/warren.git` must have immutable main tracking just the intended fixture, root `synthetic-mode` containing `success` plus LF and bare `synthetic-worker/enabled` containing `disposable` plus LF. Verify base, atomic mkdir, ownership, clean branch namespace and no alternate Git configuration. Exercise safe detach, read-only inspection, restoration and sequential reattachment. Init mounts the fixture read-only. Worker access is writable. Each checkout uses fresh emptyDir.
4. Verify local history and jobs with admission locked. After separate approval for one ID, open only the matching Role and quota, enable admission and submit once. Relock creation first and reload the same profile with admission false. Verify exactly one result, log progress, resource availability, restart recovery and UID cleanup. Preserve private evidence. After confirmed detach inspect a read-only copy using `bash deploy/upcloud/dev/verify-receipt.sh "$BARE" "$RUN_ID" "$BRANCH" "$BASE"` with values recorded independently from Warren and the immutable seed. Require the persistent claim directory, sole parent and exact tracked receipt bytes.
5. On ambiguity stop admission. Restore matching profile, database, keys and route, then reconcile the original ID. Never delete by name alone or recycle a grant. Missing identity can require manual audit of API records and retained storage. Leave it blocked if unprovable. Do not edit rows to clear the block. Revoke access or roll back only after verified drain, recovery and accounting. Keep the original control plane, local jobs and retained data intact.

## When the networks overlap

The optional [private relay](external-relay.md) uses a separate locked renderer for a callback Service backed by a managed pod. It replaces the worker's external IP peer with one combined namespace and pod selector. Choose one mode per fresh environment. The direct renderer and the single-use grant procedure are unchanged.
