# Keep one relay identity across Pod replacements

Use this optional profile for a **fresh, isolated installation**. Keep Warren on its existing host. Keep dispatch disabled. Only a named API read and a disposable return are in scope. The [temporary fixture](external-relay.md) still uses temporary state. Do not change an existing Deployment selector or mix these profiles.

See [one synthetic worker](relay-worker.md) for the separate opt-in worker profile on an isolated persistent relay.

See the [identity storage assessment](relay-identity-storage.md) for the reasons to keep the encrypted volume.

## Review offline

Use the repository's pinned Bun and locked dependencies. Run these tests without site access.

```sh
bun test scripts/uks/remote/persistent.test.ts scripts/uks/remote/reconnect.test.ts scripts/uks/remote/relay.test.ts
```

Prepare private JSON from the [relay input](external-relay.md#render-the-locked-configuration). Put that entire object under `relay`. The only other fields are `phase` and `storage`. Use `steady` for routine use. Use `enroll` only for the first boot. Supply these exact storage values after independent inspection.

```json
{
  "name": "upcloud-block-storage-maxiops-encrypted",
  "provisioner": "storage.csi.upcloud.com",
  "encryption": "data-at-rest",
  "reclaimPolicy": "Retain"
}
```

```sh
umask 077
bun --no-env-file scripts/uks/remote/persistent.ts < "$INPUT" > "$REVIEW"
```

Inspect the four sections separately. Do not apply the output as a list. The input describes required properties. It cannot prove that a class has them. Keep keys, actual site addresses and output private.

- `foundation` holds three restricted namespaces under default deny and zero quotas. Check existing namespaces and additive grants before installation. Stop on conflicts.
- `storageRequest` requests one billable 1 GiB filesystem claim. Check provider minimums, actual allocation and retention costs first.
- `stopped` reserves the internal Service address and renders a ConfigMap and zero-replica Deployment. One stable selector binds Service, policy and Deployment. Only the overlay mounts `warren-relay-state`. Its temporary directory and socket remain separate.
- `diagnostic` pairs one run's verifier with the relay on TCP 8443. The reader can get only that run's named Pod. The operator supplies a separately approved verifier and short-lived reader. The renderer grants no Pod creation.

## Check the state layout before changing a deployment

Both persistent templates mount `warren-relay-state` at `/var/lib/warren-relay`.
Only the tailnet container sees the disk. Its `TS_STATE_DIR` is
`/var/lib/warren-relay/tailscale`. Group write on a root-owned mount lets
UID 1000 create this child. It cannot change the mount's mode. Keep the
`tailscale` basename so the daemon can [restore private directory permissions](https://github.com/tailscale/tailscale/blob/v1.104.7/paths/paths_unix.go#L69-L85)
on restart. Check this behavior with the exact image and storage driver in use.

**Stop before switching layouts on a used disk.** The earlier template mounted
the disk directly at `/var/lib/tailscale`. Its state at the disk root would be
invisible to the new template. The renderer cannot inspect or migrate a disk.
With the relay stopped and the previous writer released, verify the volume,
layout, device inventory and enrollment key status independently. Keep the
original template and disk protected if there is legacy state, conflicting
evidence or uncertainty, including after an interrupted first boot. Obtain a
separate recovery or migration decision. Do not copy, erase, re-enroll or
switch back to a different layout on that disk.

- **First enrollment** requires a verified fresh filesystem with no prior
  identity or pre-existing state path. Verify that GID 1000 can create a
  directory at the mount root. Let the daemon create its own child.
- **Steady replacement** requires the same qualified claim and existing
  UID 1000 directory with persistent state. Verify the same device identity
  after replacement. Keep the enrollment key out of this template.
- **On each start**, check for a nonempty state file and owner-only directory
  access (0700 access bits, possibly with setgid). A remount can widen group
  permissions, even on files inside the directory. Verify the daemon restores
  the directory boundary before relying on it. Keep other writers out.
  Inspect metadata without printing state contents. On permission errors,
  in-memory fallback, missing persistent state or an unverified identity,
  stop the relay, confirm release and preserve the disk for investigation.
  A ready endpoint alone cannot establish persistence.

## Prove storage before enrollment

Check the actual [Kubernetes requirements](https://kubernetes.io/docs/concepts/storage/persistent-volumes/#access-modes). Use Kubernetes 1.29 or newer for stable ReadWriteOncePod. Verify provisioner 3.0.0, attacher 3.3.0 and resizer 1.3.0 or later. Check both node registrations, CSI attachment and non-root filesystem access. The [driver example](https://github.com/UpCloudLtd/upcloud-csi/blob/v1.5.1/deploy/kubernetes/setup-upcloud-csi.yaml) cannot attest to managed versions. [Legacy CSI access modes](https://kubernetes.io/blog/2021/09/13/read-write-once-pod-access-mode-alpha/) need compatible sidecars. Do not assume ordinary ReadWriteOnce excludes another Pod.

1. Obtain cost, retention and cleanup approval. Verify class parameters, volume encryption and actual Retain policy. Constrain admission for labels, writers, selectors, volumes, snapshots, Secrets, attachments, node access and privileged debugging.
2. Use a separate disposable claim with non-secret data under equivalent policy. As UID 1000, create a child named `tailscale`, set its mode to 0700 and write a marker inside it. Check a second Pod cannot mount it on either node. Isolate this test from quota limits. Verify the actual refusal reason. A scheduling failure alone proves little.
3. Stop the writer gracefully. Verify process exit, release and detach before moving. On each node in sequence, verify UID 1000 can restore private directory access after remount and read the original marker. Verify temporary files disappear on Pod replacement. Check retention and explicitly dispose of the approved test resources. Verify billing has stopped.
4. Hold activation on missing evidence, a partition or uncertain ownership. Require independent fencing if the old node cannot confirm shutdown. Never force detach or clone a live identity.

## Site activation requires separate approval

1. Install only the foundation. Keep worker quota at zero. Verify effective denials. In `warren-relay`, raise only Service and claim ceilings to one after storage qualification. Reserve the address and verify the bound claim. Install the stopped configuration. Pin the approved release, SSH identity, Service and API certificate.
2. Add a separately reviewed egress policy for exact cluster DNS, API and overlay destinations. Verify the actual DNS selector, TLS names, service translation and enforcement. Deny other destinations. Restrict the overlay to host-initiated TCP 2222 on the dedicated tag. Verify ownership and exclude additive access. No public listener or route advertisement.
3. Before staging Secrets, raise the relay Secret quota to three with a pull Secret or two without one. Permit only the optional pull, SSH and one-use enrollment Secrets. Use a short-lived non-reusable key for a non-ephemeral tagged device. Raise both Pod ceilings to one. Start one replica. Check the exact device, IP, tag, key lifetime, SSH pin and sole ready endpoint. Stop, prove release, remove the enrollment Secret and switch to the steady template. Lower the Secret ceiling to two with a pull Secret or one without it. Start one replica with the same claim. Repeat the [state checks](#check-the-state-layout-before-changing-a-deployment) and confirm the same device ID, tag and SSH pin before restoring the connection. Missing state or expired authorization requires an operator. Do not re-enroll automatically.
4. Install only the selected diagnostic scope. In `warren-diagnostics` permit one pull Secret and one tokenless verifier Pod. Verify admission, image pulls, service mapping and denials. Use separate reader and verifier credentials. Deliver diagnostic material only over protected input. Repeat the [host checks](relay-host.md) on both nodes, including same-node and cross-node relocation. Prove both diagnostic directions for each placement. These live checks remain pending.

## Protect local work before a restart

Warren loads the session and binds its callback at boot. File replacement alone cannot rotate it. Restart during local work can lose runs and remove unpublished workspaces. Require a separately authorized idle maintenance window for initial installation, every recovery and rollback.

For a live synthetic worker interrupted after reservation, use the [manual worker recovery procedure](relay-worker.md#interruption-and-rollback) and keep that one external owner isolated. The rehearsal adapter cannot do this. All other cases follow the zero-work procedure below.

Before stopping Warren, block new submissions, scheduled work and local launches across the restart. Hold this exclusion through verification or a safe rollback. Independently confirm zero queued, active, starting or unresolved work and preserve unpublished changes. Stop if the host cannot guarantee that exclusion. On loss outside a safe window, invalidate relay observations and isolate the transport. Do not restart Warren, reap work or remove workspaces. Report unresolved cleanup and require operator help. A relay lease alone cannot exclude local work.

In the window, stop the previous listeners and Warren cleanly. Verify exit before installing the fresh profiles. Restart Warren with the new session. Verify the authenticated callback, independent API read, console, database and local service health before restoring ordinary intake. Keep a protected copy of the prior local configuration for recovery. Do not restore a retired session or stale evidence.

## Integrate the reconnect supervisor

For a single SQLite primary on Linux, use the optional [host recovery adapter](relay-recovery.md) with a separately qualified site bridge.

The site owns loss detection and privileged operations. This library installs no daemon. Import `supervisor` from `scripts/uks/remote/reconnect.ts` once per installation. Wire transport loss to its returned async function. See `reconnect.test.ts` for an executable in-memory adapter. Keep the service units on manual restart. Never restart them independently.

Implement the following trusted local interface. Use bounded calls, synchronized Unix milliseconds and a generation-specific exclusive lease. Persist the last accepted link and fencing generation outside the services. Independently verify facts against the approved installation. A compromised adapter is outside the model.

| Operation | Site obligation |
|---|---|
| `now()`, `wait(ms)` | Supply checked time and a bounded delay. |
| `acquire()` | Atomically lock the installation across processes. Return null only on contention. Return a lease with trusted `approval` from the last binding. Pin the prior read-only link, allowed node numbers and identity. Use stable installation and volume UUIDs and the overlay device ID. |
| `quiescent()` | Acquire and hold the local restart exclusion above. Return true only on confirmed quiescence. Refuse before retirement otherwise. |
| `retire()` | Invalidate evidence, stop the previous services and confirm listener and socket retirement. Return true only after verification. |
| `observe()` | Return the strict observation in `recovery-proof.ts`. Use `pending` only for a confirmed transient absence before restart. No retry on failed reads or uncertain ownership. |
| `start(link, layout)` | Atomically recheck authority and the current binding. Install the new isolated layout and matching session profiles under the [host procedure](relay-host.md). Rotate channel material as needed. Return true only after verifying the pinned tunnel. |
| `diagnose(check, scope)` | Independently perform each [authenticated check](relay-host.md#verify-the-two-paths-separately). Return the actual scope, observation time and result. Only named NotFound yields `absent`. Only a fresh disposable challenge response yields `returned`. Never echo expected values as proof. |
| `commit(scope, deadline)` | Atomically confirm the lease, same live binding and checks before the exclusive deadline. Record the new link, retain only verified diagnostic evidence and release. Return true only on confirmed completion. |
| `abort()` | Invalidate this generation, drain only its relay services and release. Respect local work exclusion even on failure. Without exclusion, leave Warren running. Confirm with true. Make this safe after a late commit reply. Never touch a successor. |

For each observation match the actual device, volume, peer, pin and policy. Record one owner, one ready endpoint and one writer. Set `qualified` only with current storage, isolation, tag and credential proof. Bound `deviceValidUntil` by the next mandatory check even for a non-expiring key. Confirm the old UID and record `same`, `released` or `fenced` from actual evidence. Do not infer a release from a changed IP.

Enforce deadlines, local exclusion and ownership during each call. Preserve the high-water clock value independently across process restarts. The same supervisor checks for clock reversal across calls, including failed recoveries. Use an independent watchdog to invalidate evidence and drain on process death, timeout, lease loss or expiry. Retain fencing until cleanup completes. Never extend the approved window. The supervisor allows three initial observations with one and two second delays. It accepts observations only during their own call and for at most 30 seconds. It rechecks ownership after both diagnostics.

Treat `busy` as contention, `stopped` as a confirmed drain and `cleanup-unconfirmed` as a hard stop. Investigate before creating another supervisor. Treat `reconnected` as a scoped result only before `validBefore`. No result admits work. Loss, expiry or changes require fresh evidence.

## Stop and roll back

Require the idle window above. Disable recovery, withdraw diagnostics and follow [host rollback](relay-host.md#loss-and-rollback). Remove the verifier, reader permissions, temporary material and site egress exceptions. Scale to zero. Confirm empty endpoints and volume release. Restore Pod and temporary Secret ceilings to zero. Retain only explicitly approved resources with matching quotas. Keep the identity out of routine backups. For retirement revoke the device, confirm detach and obtain separate approval to dispose of retained storage. Restore original policies only after isolation. Verify costs and effective denials.
