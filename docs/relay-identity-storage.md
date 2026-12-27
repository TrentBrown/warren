# Where to keep the relay identity

**Keep the retained encrypted volume and the tokenless Pod.** A dedicated
Kubernetes Secret could remove a disk attachment from replacement. Two
processes can still load the same identity. Even a successful conditional
write cannot retire the first process. Secret custody also gives the relay
a new Kubernetes credential.

This [evaluation](https://github.com/TrentBrown/warren/issues/67) changes
no deployment or activation requirement. It combines source inspection
with an offline exercise. It establishes no site, image or tailnet result.

## What changes for an operator

| Question | [Current persistent profile](persistent-relay.md) | Dedicated Secret under consideration |
|---|---|---|
| Where does state live? | Only `tailnet` mounts the retained filesystem. UID 1000 owns the private `tailscale` child. | An operator pre-creates one mutable Opaque Secret, here `relay-state` in `warren-relay`. The daemon reads it into memory. |
| What authority does the Pod need for state? | No Kubernetes API token or state role. The kubelet and storage infrastructure manage mounts. | A rotating API token and permission to read and rewrite the whole named object. |
| What delays replacement? | Confirm exit, release, detach and mount on the new node. Qualify CSI and permissions first. | No disk transfer. Still confirm exit or independently fence the old node. DNS, TLS, API, token rotation, quota and write availability now affect state. |
| What must the operator maintain? | A billable 1 GiB request, provider minimums, retention charges, attachment recovery and protected snapshots. | One more Secret against the quota through enrollment and steady use, policy and admission controls, key management, audit and restore controls, plus independent fencing. |

The [storage request](../scripts/uks/remote/persistent.ts) asks for
`ReadWriteOncePod`. Verify actual encryption, Retain policy and exclusion
on both nodes as in [storage qualification](persistent-relay.md#prove-storage-before-enrollment).
Ordinary ReadWriteOnce can admit same-node peers. Even
[ReadWriteOncePod](https://kubernetes.io/docs/concepts/storage/persistent-volumes/#access-modes)
cannot exclude a second process within a Pod, retire a partitioned daemon
or protect a copied disk. One replica, Recreate, a lease, quota and one
ready endpoint do not prove release.

## Client and API trace

The [relay input](../scripts/uks/remote/relay-input.ts) accepts a mirror
digest supplied by the operator. Example digests identify no release.
This trace pins the persistent guide's **v1.104.7** reference to
[cbc74fe](https://github.com/tailscale/tailscale/commit/cbc74fe48ef1b1649f69a4d9a602319427e25102).
Require signed provenance for the precise mirror, build features including
the Kubernetes store, entrypoint and environment before applying it.
Repeat the trace on drift. The scope is userspace TCP Serve with
`TS_AUTH_ONCE=true`, no operator and no file-based daemon config.
Certificate sharing, OAuth and workload federation are out of scope.

The [Pod template](../scripts/uks/remote/relay-pod.ts) explicitly sets
`TS_KUBE_SECRET=""` and uses `TS_STATE_DIR=/var/lib/warren-relay/tailscale`
for both persistent phases. [An unset variable][settings] can default to
`tailscale` in Kubernetes. With the explicit empty value the boot client
skips Secret setup. Enrollment, updates and restart use the filesystem
without Secret API requests. A [nonempty name][args] instead selects
`--state=kube:relay-state`. A writable local state directory still serves
other files and defaults to `/tmp` on that path. It supplies no backup
identity.

For the alternative, the named URL below is
`/api/v1/namespaces/warren-relay/secrets/relay-state`. The minimum
**Secret** rights with successful permission probes and separate enrollment
are `get` and `update`. The optional `patch` path changes behavior.

| Phase | Requests and consequences in this profile |
|---|---|
| Every start | [Containerboot][setup] and [kubestore][init] each check permissions. The [client][checks] POSTs to `/apis/authorization.k8s.io/v1/selfsubjectaccessreviews` for named Secret verbs `get`, `update`, then `patch` and `create`. An explicit denial of either of the first two fails setup, even with patch permission. Probe errors can instead log and continue, or disable optional paths. Verify cluster-scoped self-review `create` separately from Secret rights. |
| Initial enrollment | Boot GETs the named object even with `TS_AUTHKEY`. Start with an empty dedicated object and a separate one-use key. The [daemon load][load] GETs state. Login and state writes are separate operations. A successful login alone proves no durable write. |
| Updates without patch | For a [write or removal][write], GET the named object, change the field and PUT it back with its [resourceVersion][metadata]. A conflict can reject stale object versions. A new GET can still precede a write of stale field data. Routine [state reads][cache] use memory. |
| With patch | Writes GET then JSON PATCH the named object, adding `/data` if empty or individual fields otherwise. Removal uses JSON PATCH directly. No ownership or version test guards those patches. In Kubernetes [boot][boot] with [patch enabled][guard] also GETs and resets metadata via strategic merge PATCH, can publish device ID and endpoints, and [attempts to remove][auth] the state object's `authkey` via JSON PATCH even with separate enrollment. |
| Shutdown and restart | Only the patch-capable Kubernetes path adds the [shutdown GET loop][shutdown]. Its [consistency check][consistency] can accept empty state and cannot make login atomic. The next boot repeats probes, GETs and possible writes. A healthy saved identity needs no enrollment key. Refuse partial, unexpected, stale or empty steady state and interactive login. |

A missing object at setup fails without create permission. If it disappears
later, the store can treat a 404 on load as absent state and attempt a
collection POST on write. Deny that request. Stop on API or identity
uncertainty, preserve evidence and reconcile independently. A denied write
does not withdraw an already loaded identity.

## How far isolation goes

- **Credential exposure.** Keep automatic token mounts off. A
  [projected volume](https://kubernetes.io/docs/concepts/storage/projected-volumes/)
  mounted only into `tailnet` could supply a short-lived Pod-bound token
  for the API audience, `namespace` and `ca.crt` at
  `/var/run/secrets/kubernetes.io/serviceaccount`. Both clients need these
  files. The [client][client] caches the token for 30 minutes and expires
  it on a 401 for a later request. Verify rotation and failure handling.
  Keep the socket, process namespace and mounts isolated from the forwarder.
  The API server authenticates the token. RBAC authorizes requests for
  the account and cannot tell which container used the token.
- **Object scope.** A namespaced Role with `resourceNames: ["relay-state"]`
  can limit the Secret verbs above. Exclude list, watch, delete and create.
  [Top-level create cannot be name-limited](https://kubernetes.io/docs/reference/access-authn-authz/rbac/#referring-to-resources).
  No Pod reads or Event rights are needed for this path. With both
  `POD_NAME` and `POD_UID`, the client can probe optional Event get, create
  and patch. Leave them off. Check default discovery, self-review and
  additive bindings too. Name scope covers every field and a replacement
  object of the same name.
- **Enrollment.** The kubelet supplies only `tailnet` with `TS_AUTHKEY`
  from `relay-enrollment` at first boot. Use a short-lived, single-use key
  for a non-ephemeral tagged device. Remove it after confirmed release.
  Grant no API reads of enrollment, SSH or pull Secrets. Verify the state
  Secret contains no `authkey` before each start. Without an explicit key,
  [boot can consume one from state][setup] if patch is available. A state
  writer could inject one. Separate objects alone cannot enforce this rule.
- **Network scope.** Both clients default to `https://kubernetes.default.svc`
  on TCP 443. Allow only approved cluster DNS (UDP and TCP 53 where used)
  and the verified API path including service translation, backend ports
  and certificate names. Both [boot][kube] and [daemon][init] support
  `TS_KUBERNETES_READ_API_SERVER_ADDRESS_FROM_ENV=true` for the service
  host and HTTPS port (`KUBERNETES_SERVICE_HOST` and
  `KUBERNETES_SERVICE_PORT_HTTPS`). Verify the actual destination and TLS identity.
  The [forwarder](../deploy/upcloud/relay/forwarder.sh) already needs the
  API Service on 443 for the host's separate authenticated session.
  [NetworkPolicy](https://kubernetes.io/docs/concepts/services-networking/network-policies/)
  selects Pods. It cannot reserve that route for one container, inspect
  HTTPS resource names or isolate loopback. Preserve restricted overlay
  control and transport egress, host-initiated tagged TCP 2222 and the
  scoped return on 8443. Keep workers away from the API, host management,
  metadata and unrelated destinations.
- **Indirect access.** Restrict use of the account, token issuance,
  workload creation and edits, exec, debugging, admission mutation,
  controllers, node administrators and backup agents. A workload creator
  could mount the Secret without a direct read grant. Check other namespaces,
  cluster roles and impersonation. Keep the [host boundary](relay-host.md),
  named reader, per-run authorization, callback isolation and SSH pin
  independent. Never give the relay host administration credentials.
- **Copies.** Verify [Secret encryption at rest](https://kubernetes.io/docs/concepts/security/secrets-good-practices/)
  including existing etcd records, KMS custody and rotation. Base64 offers
  no confidentiality. Protect disk and control-plane snapshots, backup
  readers, retention and restores. Prevent automatic restore into a live
  namespace. Keep Secret payloads out of audit bodies, admission logs,
  debug output, environment dumps, support bundles and Git. Restrict logs
  and collect only redacted metadata. Require provider evidence for managed
  controls.

## Reproduce the decision offline

With repository dependencies installed, run from the root.

```sh
bun --no-env-file test scripts/uks/remote/identity-storage.test.ts
```

The [seven tests](../scripts/uks/remote/identity-storage.test.ts) use an
inert marker, a temporary file and a one-field in-memory Secret model.
They run no daemon, Kubernetes client or network service.

1. Both stores preserve the device marker across orderly handoff. The disk
   exercise closes and reopens a file. The Secret exercise loads the
   updated field into a fresh reader.
2. Two readers keep independent copies after API access ends. A stale PUT
   conflicts in the model. After a fresh GET, PUT accepts the old field.
   An unconditional PATCH also restores stale data. These are modeled
   [API semantics](https://kubernetes.io/docs/reference/using-api/api-concepts/#updates-to-existing-resources),
   not observed cluster responses.
3. A separate trusted record checks the device, revision and exclusive
   holder. It rejects a competitor, lost ownership, uncertain release,
   unavailable state, wrong or older markers and retired devices. It
   assumes independent proof of exit and detach. Neither store supplies
   this record. Refusing storage access cannot stop cached identity use.
4. Revocation forces a different device marker. Configuration rollback can
   reopen only the current approved state. The tests cannot prove CSI
   exclusion, actual login, revocation timing, network policy or fencing.

## Recovery boundaries

For a future separately authorized qualification, use only disposable
identities and preserve the [maintenance window](persistent-relay.md#protect-local-work-before-a-restart).

1. Block admission, isolate the transport and invalidate stale observations.
   Require confirmed process exit and disk release or independent fencing.
   On a partition or an unknown owner, hold both sides. Never force detach.
2. For an orderly move, check the same storage object, layout, permissions
   and current generation against independent inventory. Prove the sole
   device ID, tag, address, SSH pin and backend, then repeat both
   [direction checks](relay-host.md#verify-the-two-paths-separately).
3. For possible exposure or loss, quarantine old copies, withdraw access
   and revoke the device and outstanding enrollment authority. Verify
   that old access has ceased independently. Token expiry or Secret
   deletion is insufficient. Require a separate decision for fresh
   storage, a fresh key and a distinct device. Recheck pins and policy.
4. Roll back configuration only after release, with the same verified,
   compatible current state. If custody or layout changed, stay stopped.
   Never replay a snapshot, clone an identity across stores or reactivate
   a revoked device.

Reconsider Secret storage only with evidence for the exact image, effective
least privilege, protected copies and an independent way to stop a previous
holder even during a partition. Until then the saved attachment step does
not justify the added authority.

[settings]: https://github.com/tailscale/tailscale/blob/v1.104.7/cmd/containerboot/settings.go#L110-L123
[args]: https://github.com/tailscale/tailscale/blob/v1.104.7/cmd/containerboot/tailscaled.go#L68-L82
[setup]: https://github.com/tailscale/tailscale/blob/v1.104.7/cmd/containerboot/settings.go#L368-L419
[init]: https://github.com/tailscale/tailscale/blob/v1.104.7/ipn/store/kubestore/store_kube.go#L107-L158
[checks]: https://github.com/tailscale/tailscale/blob/v1.104.7/kube/kubeclient/client.go#L379-L484
[load]: https://github.com/tailscale/tailscale/blob/v1.104.7/ipn/store/kubestore/store_kube.go#L549-L572
[write]: https://github.com/tailscale/tailscale/blob/v1.104.7/ipn/store/kubestore/store_kube.go#L461-L546
[metadata]: https://github.com/tailscale/tailscale/blob/v1.104.7/kube/kubeapi/api.go#L76-L81
[cache]: https://github.com/tailscale/tailscale/blob/v1.104.7/ipn/store/kubestore/store_kube.go#L303-L325
[boot]: https://github.com/tailscale/tailscale/blob/v1.104.7/cmd/containerboot/main.go#L461-L476
[guard]: https://github.com/tailscale/tailscale/blob/v1.104.7/cmd/containerboot/settings.go#L454-L458
[auth]: https://github.com/tailscale/tailscale/blob/v1.104.7/cmd/containerboot/main.go#L693-L701
[shutdown]: https://github.com/tailscale/tailscale/blob/v1.104.7/cmd/containerboot/main.go#L496-L505
[consistency]: https://github.com/tailscale/tailscale/blob/v1.104.7/cmd/containerboot/kube.go#L214-L269
[client]: https://github.com/tailscale/tailscale/blob/v1.104.7/kube/kubeclient/client.go#L34-L214
[kube]: https://github.com/tailscale/tailscale/blob/v1.104.7/cmd/containerboot/kube.go#L30-L165
