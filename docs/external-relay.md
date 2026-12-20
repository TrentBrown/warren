# Private transport for one external fixture

Keep Warren, its database and the ordinary console on the operator host. Only the synthetic worker and an isolated transport pod belong in the cluster. Use this profile when subnet routing would overlap the host network. Keep the [external worker qualification and recovery rules](external-worker.md#qualification-still-pending).

**Rendering is offline.** The result starts with zero workers, zero relay replicas and no relay egress. It cannot establish connectivity. Deployment, site-specific egress, identity enrollment, costs and a live grant each need separate authorization. No load balancer, public ingress, subnet advertisement, controller in the cluster or new control-plane allowlist entry is required by the design.

## Paths and trust

The examples use invented addresses. Verify ownership independently before generating configuration.

| Connection | Example |
|---|---|
| API | Warren connects to a host-only alias at `10.128.0.1:16443`. The forwarder opens only the in-cluster Kubernetes Service at `10.128.0.1:443`. Warren validates the Service IP certificate against the cluster root. The short-lived controller token stays inside TLS. |
| Callback | The worker connects to the fixed Service at `10.128.0.10:8443`. It selects the relay pod, here `192.168.1.8:8443`. The reverse forward ends on the host-only alias at `10.128.0.10:8443`. Warren binds that address. The worker checks its IP certificate against a separate CA. |
| Transport | The host initiates one SSH connection through a tagged tailnet peer, here `100.70.1.8:2222`. A userspace [TCP Serve forward](https://tailscale.com/docs/reference/tailscale-cli/serve) reaches loopback port 2222 inside the pod. The two application TLS sessions pass through unchanged. |

## Render the locked configuration

Use the public contract file described in [external worker](external-worker.md#prepare-a-private-profile-offline). Reserve a distinct IPv4 ClusterIP for the callback Service and set `callbackIp` to it. Verify the API Service address against the cluster. Both addresses and the backend IP must be distinct RFC 1918 addresses. Confirm the callback reservation has no other owner. Both aliases must be free of local, tailnet and existing route conflicts. Never export the server profile to the renderer.

Build the forwarding image from a clean copy of the recipe directory. Review the pinned base and installed package versions. Qualify a separate, signed mirror of a Tailscale containerboot image supporting non-root userspace mode, memory-backed local state, [explicitly disabled Kubernetes Secret storage](https://tailscale.com/docs/features/containers/docker/docker-params) and TCP Serve. Verify the exact image pair on the worker platform before publication or use. Qualify authenticated read-only pulls for four distinct digests independently of the render. The transport references must end in `/warren-forwarder@sha256:<digest>` and `/warren-tailscale@sha256:<digest>`.

```sh
docker build -t warren-forwarder:local deploy/upcloud/relay
```

Write one public JSON object to a private input file. Set `apiIp` to the verified Kubernetes Service address, `contract` to the original public worker object, and `sshImage` and `tailImage` to the verified digest references above. Pass the original bytes directly. Do not preprocess with a JSON tool that may discard duplicate members or additional documents. The command rejects both. Confirm the rendered run ID and addresses against the approved inputs.

```sh
bun --no-env-file scripts/uks/remote/relay.ts < "$PUBLIC_RELAY"
```

Inspect the JSON List offline. Neither relay command takes flags. Do not layer the direct worker policy over this list. Start in fresh namespaces, with protected writers and role bindings. The worker's only egress peer combines the relay namespace and run-specific pod labels. The relay's matching ingress requires the worker namespace and run label together. The only permitted callback port is TCP 8443. Confirm that the Service, Deployment, labels and EndpointSlices are managed solely by trusted identities. Do not reuse a Deployment selector for another run.

## Private relay pulls (offline option)

Omit `pullSecret` to keep the original List. To review private pulls, add
`"pullSecret": "relay-pull-a"` to the top-level relay input. The only other
choice is `relay-pull-b` for rotation. Use the same registry and parent path
for both relay pins, for example `images.example/team/warren-forwarder`
and `images.example/team/warren-tailscale`, each followed by its verified
digest. Check the exact host, owner, names and digests against an independent
allowlist. Matching paths alone establish no trust.

Compare both renders. Only the zero-replica Deployment changes. Its
`spec.template.spec.imagePullSecrets` contains one name in
`warren-fixture-relay`. The [kubelet uses this local reference](https://kubernetes.io/docs/tasks/configure-pod-container/pull-image-private-registry/).
Neither container receives the reader. Keep the Pod and accounts tokenless.
Do not install node credentials, patch ServiceAccounts or use the option
for the callback client or worker. Worker admission rejects pull references.
Worker image access still needs independent qualification.

### Approval checklist and proposed limits

- [ ] Keep the locked rehearsal unchanged. The generic List includes worker
  resources and supplies no relay quota. Do not apply it as a rehearsal.
  Review the isolated relay subset and quota separately. Require an owner,
  exact diff, time window, cost ceiling, stop conditions and cleanup owner
  for each step. Approval to stage grants no Pod creation or transport use.
- [ ] Verify provenance, release signatures, platform and package privacy.
  Confirm a dedicated expiring reader can read exactly the two packages
  across its effective grants, with no push, delete, admin or unrelated
  access. Exclude publisher and personal credentials. Record the issuer,
  owner, expiry in UTC, renewal deadline and revocation contact privately.
- [ ] Audit [direct and indirect Secret access](https://kubernetes.io/docs/concepts/security/secrets-good-practices/).
  Restrict get, list, watch and writes to required trusted actors. Protect
  role bindings, admission, quotas, node access and service account use.
  Restrict creation, editing and scaling of Pods and controllers, including
  jobs, debug containers, exec and attach. A workload writer can mount a
  Secret without direct read permission. Enforce the reviewed template and
  allowed Secret names at admission. Reject extra mounts, environment
  sources, injected containers, account defaults and alternate pull paths.
  Stop if effective permissions or the admitted object cannot be verified.
- [ ] Only after staging approval, have a trusted provisioner deliver one
  immutable `kubernetes.io/dockerconfigjson` Secret in the relay namespace
  through a protected channel. Limit the registry entry to the reviewed
  source. Protect storage, backups and audit logging. Keep data out of
  manifests, arguments, shell history, logs, diffs, tickets and receipts.
  Check type, name, namespace, UID and owner without printing Secret data.

Proposed relay [quota ceilings](https://kubernetes.io/docs/concepts/policy/resource-quotas/)
are totals. Confirm actual usage first. Keep claims at zero and leave the
Service ceiling unchanged. Keep the separate callback rehearsal locked at
zero Pods, Secrets and claims throughout. Leave worker resources untouched.

| Separately authorized state | Secrets | pods and count/pods |
|---|---:|---:|
| Locked before and after | 0 | 0 |
| Stage one reader only | 1 | 0 |
| Replace reader with temporary overlap | 2 | 0 |
| Single pull probe, no overlap or transport | 1 | 1 |
| Future transport preparation with reader, relay-ssh and relay-enrollment | 3 | 0 |
| Future transport preparation with both readers during rotation | 4 | 0 |

Quota limits object counts, not who can use them. Change the existing
ceiling under approval. A second quota cannot relax the first. Remove the
old object before reducing the ceiling and verify usage. Count each further
overlap separately or stop. Transport startup needs its own decision.

### Future pull validation on two nodes

All four cases are pending separate approval. Keep the Deployment at zero.
Run one short-lived, restricted Pod at a time, bound by scheduling constraints
to the approved node. Verify the actual node UID. Use only the selected
digest, `imagePullPolicy: Always`, a tokenless account, no mounts or enrollment,
no Service selector match, deny all Pod traffic, bounded resources and
deadline, and restart policy `Never`. Override the entrypoint with an absolute
path independently verified absent in the pinned image. Expect a start
failure after download. Stop on execution or uncertain event ordering.
Node registry access must already be authorized independently of Pod egress.

| Node | Forwarder digest | Tailnet digest |
|---|---|---|
| A | A1 pending | A2 pending |
| B | B1 pending | B2 pending |

For each cell, first prove the manifest, config and layers absent from the
runtime and intermediate caches. Use independently cold test capacity if
layers overlap. Do not evict shared workloads or clear a node cache. Check
anonymous denial and a no-reference control on the same node. Require an
explicit registry authorization denial, with no fallback identity. Clean up
the control before the positive attempt. Stop on unexpected success, timeout
or ambiguous denial.

Repeat with exactly the authorized reference. Correlate UTC interval, Pod
UID, admitted spec, node, platform, digest, Secret UID and reader with
sanitized registry authorization and runtime download records. Verify the
manifest, config and layer digests and transferred bytes. A Pod event,
startup failure or [Always policy](https://kubernetes.io/docs/concepts/containers/images/#image-pull-policy)
alone cannot exclude cache reuse. Mark missing attribution or cold evidence
inconclusive. Delete the owned probe by UID, confirm absence and restore both
Pod ceilings to zero before leaving the window. No result authorizes rollout.

### Renewal, revocation and rollback

Before expiry, stop new work and drain under change control. Keep replicas
at zero. Recheck scope and pins on a fresh reader credential. Use the other
reserved name with separately approved overlap, or remove the old one first
and accept downtime. Verify the new reference, retire the old Secret and
reduce quota. Require fresh four-cell qualification before use. Revoke the
old credential at its issuer and verify denial without cache. Expired,
unverified or compromised credentials must stay out of service.

On failure stop probes, keep the relay stopped and revoke suspect credentials
immediately. For teardown remove package grants too. Verify denial after
issued sessions expire and check for outstanding access. Secret deletion
alone cannot revoke a token, stop an existing Pod or remove cached images.
Remove only owned objects, restore the reviewed template without the reference
and verify zero usage and the original locked quotas. If transport was
separately active, follow the drain and identity cleanup below. Preserve
sanitized evidence and keep access closed until the owner resolves discrepancies.

## Before a separately approved transport rehearsal

1. On the host, isolate the forwarding account from Warren's files. Bind both Service IPs as local-only /32 addresses. Block non-loopback traffic to the aliases, prevent fallback routing if they disappear and limit the high API port to Warren. Restrict the forwarding process to the fixed callback destination and verified peer. Leave ordinary listeners private. Do not publish the aliases or enable routing between networks.
2. Use fresh dedicated Ed25519 keys. In the relay namespace prepare immutable Secret `relay-ssh` with `host` (unencrypted server private key) and `authorized_key` (one plain client public key, algorithm and base64 only). Restrict readers, encrypt at rest and protect backups. The individual read-only mounts require pod replacement for rotation. Put only the client private key in `/etc/warren-relay/client` with mode 0600 on the host. Independently pin the server public key in a dedicated, protected `/etc/warren-relay/known_hosts` entry for `[100.70.1.8]:2222`. Never learn the pin from the first connection.
3. Limit the tailnet grant to this operator host initiating TCP 2222 on this tagged relay. Audit other grants and device ownership. No Funnel, exit node, advertised routes, general SSH sessions or tailnet access from the worker. Supply a narrowly scoped, short-lived, single-use enrollment key in `relay-enrollment` under `authkey`. Only the tailnet container receives it. Its memory-backed state survives container restart within this pod. After pod replacement retire the old identity and provision fresh enrollment, even when reusing the Service. Verify the new tailnet peer and host pin before reconnecting.
4. Keep default deny. Review a separate, site-specific allowance for the relay pod only, limited to the real API destinations and ports as seen after translation and required tailnet control, transport and constrained DNS dependencies. Prefer a controlled egress gateway where destination enforcement needs it. Verify denials for unrelated traffic, host and metadata routes, and unreviewed additive policies. Both containers share a network namespace. If policy cannot enforce the boundary, stay locked. Do not add worker DNS, API, metadata, console, database or Internet access.
5. Only under transport authorization, qualify the selected images, one replica and exactly one ready backend. Verify the actual pod UID, IP and matching run, Service and EndpointSlice, including after rescheduling. Confirm loopback SSH, the authorized listener and no other exposed endpoints. Before using a controller credential, validate the API certificate chain and IP SAN through the tunnel. Check both callbacks and denials from disposable endpoints on each eligible node. Confirm the actual CNI selects the intended pods after translation and rejects unrelated namespaces, labels and ports. Do not infer this from a successful render.

## Generate the host argument vector

After independently verifying both Service IPs, the current backend and its tagged tailnet address, inspect this JSON argv locally. The client checks syntax and distinctness. It cannot establish ownership or current reachability.

```sh
echo '{"apiIp":"10.128.0.1","callbackIp":"10.128.0.10","podIp":"192.168.1.8","peer":"100.70.1.8"}' |
  bun --no-env-file scripts/uks/remote/relay-client.ts
```

Use exactly that argument array with a trusted operator supervisor after authorization. Avoid shell evaluation. Use the same API IP and port 16443 in the local private profile with admission off. Test the approved connection and both TLS identities, wrong host pin, wrong roots, restricted SSH behavior, interruption and reconnect. Forward setup alone cannot confirm the target is available. Require a fresh read and private callback test. Keep workers locked until the full external procedure passes.

## Failure and rollback

Both peers check for a silent disconnect every 15 seconds with three missed responses. Confirm the old reverse listener has gone before reconnecting. On any loss, refusal ambiguity, identity change or stale bind, relock creation, keep the same recovery profile and reconcile the original run. Never issue a second grant to resolve uncertainty. After backend replacement independently verify the peer and Service again and regenerate the reverse listener for the new pod IP. Keep the approved Service addresses and application trust stable through recovery.

After verified drain, UID cleanup, detach and evidence preservation, stop the client, confirm both listeners are gone, scale the relay back to zero, revoke its grants and enrollment, remove only owned exceptions, identities and aliases and recheck normal local operation. Preserve retained storage. Restore the original site baseline under change control. Keep an unresolved run blocked.
