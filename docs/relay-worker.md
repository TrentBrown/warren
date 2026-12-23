# One synthetic worker through the persistent relay

This is an offline qualification path. Keep Warren, its console, database and local runtime on the existing operator host. Only the disposable fixture runs remotely. The [read-only rehearsal](relay-host.md) stays locked. A healthy rehearsal cannot authorize a worker. Changing profile, opening admission, provisioning storage and attempting a live run each require separate operator approval.

## Review the installation with admission closed

1. Use the [persistent installation](persistent-relay.md) and its existing restricted namespaces, single backend, stable identity, internal Service and default-deny policies. Confirm a single trusted local writer, recoverable database, synchronized clocks, no outstanding worker and no residual grant. Stop the diagnostic client and retire its temporary permissions. Keep the worker namespace's existing `hold` at zero Pods. Stop on drift.
2. Prepare the [external contract and fixture](external-worker.md) privately. Use a fresh run ID, independently verified base, distinct pinned initializer and synthetic images, the callback Service IPv4 and its own CA. Approve the source, signatures, reader scope and authenticated pulls on every eligible node before use (#69). The policy permits zero worker Secrets. Do not copy relay credentials into the job or relax the Pod template. Keep real projects, model credentials and provider access out of the fixture.
3. Review the following output section by section. It contains alternatives for different times. Never apply the entire file or combine it with the direct renderer.

```sh
bun --no-env-file scripts/uks/remote/worker-policy.ts < "$CONTRACT" > "$PRIVATE/sections.json"
```

- Review `prepare` under the original zero quota. Close the role first. Confirm a dedicated short-lived external-controller identity and the named Pod, log, metric and UID cleanup permissions. The account must have no other grants. Verify the v1 validating admission policy and binding fail closed for any variation from the reviewed Pod in this namespace. Confirm enforcement with server dry runs under the actual identity before allowing creation, accounting for the quota and role while closed. Check policy status and denied mutations independently. Require effective isolation across all additive network policies. The sole worker connection is TCP 8443 to the relay, with matching namespace **and** Pod selectors in each direction. Check Service translation, selected backend, actual enforcement, default denials and lack of public egress independently.
- Review `storage` only after cost, encryption, restore, retention and cleanup approval. Update the existing hold in place with both Pod counters at zero. Bind `fixture` to the separate 10 GiB encrypted Retain volume `warren-external-fixture` with class `warren-encrypted-retain` and ReadWriteOnce. Keep the permanent relay identity disk separate. Independently prepare and detach the UID 1000 writable [marked bare origin](../scripts/synthetic-worker/README.md) with the agreed success base. Verify exclusive access, empty attempt history, recovery and placement before allowing scheduling.

## Start isolated services without a grant

Follow the [host staging and isolation checks](relay-host.md) using a fresh link. Change only the link's `access` from `read` to `worker` for this capability, then regenerate the session, service inputs, policy fingerprint and scope for the actual installation. Use the same validated link in all three files. Protect inputs outside repositories, mounts accessible to workers and logs.

| Reader | Private inputs |
|---|---|
| Warren | Set `WARREN_REMOTE_WORKER_PROFILE` to a strict JSON file containing only `mode` equal to `relay-worker`, `link`, `apiKey`, `callbackKey` and `signingKey`. Use three independent random keys of 32 bytes each encoded as lowercase hex. Use the local runtime and token authentication. |
| API service | Only `role` equal to `api`, `link`, `apiKey` and scoped `apiToken`. Set the link deadline no later than credential expiration. |
| Callback service | Only `role` equal to `callback`, `link`, `callbackKey`, leaf `cert` and private `key` for the callback IP. |
| Forwarder | Only its restricted SSH identity and pinned host configuration. |

Repeat the independent preflight in the actual environment. Verify the pinned connection, host isolation, overlay, cluster controls and named read with `bun --no-env-file scripts/uks/remote/verify-api.ts` using the server profile environment. A present Pod requires reconciliation. Prove return reachability separately under equivalent controls. A disposable challenge belongs to the read-only session. Never transplant its evidence. The configured node describes the check scope. Verify actual scheduling independently.

After startup the trusted operator must publish [protected observations](relay-host.md#record-and-expire-evidence) to the profile path plus `.evidence`, scoped to the new link hash emitted by `host.ts`. Require fresh healthy `relay`, `api`, `host`, `overlay` and `cluster` checks. Leave an unobserved optional fixture absent. A failed return closes admission. Only authenticated traffic from a live matching worker establishes the worker callback. Never write that row. Recheck and renew actual observations before five minutes while draining. Require more than 720 seconds of remaining credential life at submission for a 600-second job and 120-second margin.

## One supervised submission

1. After separate live approval, review `authorizeOnce` in order. Update the same hold to one Pod, verify enforcement, then enable create last. Verify the admission binding, negative controls, node readiness and image availability again. Arrange independent relocking even if the operator process exits. The file deadline does not revoke cluster permissions.
2. Have the trusted issuer atomically publish a regular file at the profile path plus `.grant` in the protected directory. Use private permissions, owned by root or the server user, as for evidence. Its only JSON fields are `scope` (current link hash), `runId` (exact contract ID), `issuedAt` (current Unix milliseconds after server startup) and `until` (strictly later, at most 30,000 ms after issue). Never renew an outstanding grant. Warren checks at reservation and again before sending.
3. Read **External workers** or `warren doctor relay --json` as operator. Exit 0 indicates a current offer. Exit 1 means locked or unavailable. See [other exit codes](relay-host.md#read-status). Submit the displayed fixture once via Dispatch or the [exact run request](external-worker.md). Track the original ID. A durable row spends it even if the response is lost.
4. Immediately remove the grant and use `relock` in order on response, expiry, interruption or uncertainty. Remove create before returning both counters to zero. Verify effective removal. Keep named observation, callback and cleanup available. Inspect progress, accepted result, matching UID deletion and confirmed absence separately. After release verify the claim, exact receipt and parent against the independent base with `deploy/upcloud/dev/verify-receipt.sh` as in the external guide.

## Interruption and rollback

A completed API request can fail even when the connection works. For example, a rate-limited Pod read blocks reconciliation until a newer successful independent named read is recorded. Other current checks stay valid. A failed read never proves absence, and an ambiguous create still spends the run ID.

A completed error fetching optional logs or metrics leaves that sample unavailable. A broken connection during either sample stops reconciliation until the affected paths are requalified. Write errors do not change the named read. Check the original run for submission uncertainty or a pending delete. A failed delete keeps ownership until Warren confirms cleanup and absence.

On loss, revoke the grant, relock and invalidate observations. Preserve the database, Pod identity, disk and original ID. Never replay a create. A confirmed pre-send withdrawal is recorded durably as a failed launch. Release it only after the qualified API verifies the named Pod is absent. Preserve a conflicting Pod for investigation. Any uncertainty after sending remains unresolved even on absence unless terminal ownership and UID have already been established.

### Manual recovery with one external owner

The rehearsal adapter requires zero unresolved rows and cannot recover a worker. Never falsify its hold check. Use a separately approved, supervised maintenance window with the following conditions.

1. Keep create disabled in the cluster and withdraw the grant and evidence. Externally exclude every intake, queue consumer, scheduler, local launch and automatic restart across the window. Verify effective exclusion even for in-flight requests. If exclusion cannot be held, isolate transport and defer restart.
2. Independently compare the full durable run and queue inventory with the host process, sandbox, workspace and pending cleanup inventories. Require exactly one unreaped external owner, matching the authorized database, run ID, attempt, branch, base, binding and any pinned UID. Verify that it has no local workspace or process. Require zero **other** queued, active, starting or unresolved work, including unpublished local recovery. Preserve unpublished changes and verify a recoverable database backup. If any ownership, work or cleanup is unclear, keep the lock and stop. Never delete or rewrite the original row to simulate idle.
3. Stop the previous listeners and Warren cleanly, verify exit and keep a single writer. Restore the same contract, API endpoint and CA, worker mode and signing key. Requalify the actual peer and isolated services with a new session. Start without evidence or grant. Independently verify the named read and effective isolation before publishing fresh observations. All participating checks must follow the most recent loss. While locked, let only the original row reconcile. Compare the identity again, inspect its recorded outcome and confirm cleanup. Restore ordinary intake only after the local service, console and database pass verification and the operator confirms a safe release. Otherwise retain the exclusion and escalate.

If identity differs, a submission is uncertain without a verified Pod, or cleanup cannot be confirmed, keep admission closed for operator investigation. Never delete by name alone or clear ownership manually.

After confirmed release revoke the temporary identity, remove worker-only permissions and return policies, restore the prior stopped quotas and verify the previous baseline. Preserve retained volumes until separately authorized. Restore the previous host configuration with no grant. Record any unresolved ownership before stopping. Live enforcement, audited attribution, storage, image pulls and a real run require independent evidence (#51).
