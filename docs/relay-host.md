# Rehearse an isolated, read-only relay

See the [persistent relay](persistent-relay.md) for a separate installation with a stable identity.

**Dispatch stays disabled in this rehearsal profile.** See [one synthetic worker](relay-worker.md) for the separate worker profile. Neither a successful read nor a diagnostic return opens a grant. The relay has no worker controller or run signing key.

This is an offline installation plan for a separately approved Linux rehearsal. Keep Warren, the database, console and ordinary local jobs on the existing host. Keep the ordinary listener private. Leave `WARREN_REMOTE_WORKER_PROFILE` unset to disable external workers. The [direct profile](external-worker.md) remains available for direct routes only. Never put the [SSH relay](external-relay.md) in Warren's network namespace.

## Read status

Sign in as operator and expand **External workers** in the Instance facts rail. Expand each check for the evidence, scope, last attempt, last success, freshness, explanation and next action. Or use the existing authenticated Warren client configuration.

```sh
warren doctor relay --output pretty
warren doctor relay --json
```

Both read the operator projection from `GET /instance`. The CLI accepts HTTPS or loopback HTTP, follows no redirects and limits the read to five seconds and 64 KiB. It has no target or probe flags. No account, SSH, cluster or worker contact, grants, repairs or state changes occur during diagnosis. [Deployed-test doctor](k8s-doctor.md) is a separate procedure.

| Exit | Meaning |
|---|---|
| 0 | A direct or relay worker profile permitted a submission at the recorded time |
| 1 | Locked, disabled or unusable status |
| 2 | Usage error |
| 3 | Connection, response or configuration error |
| 4 | Missing or rejected operator authentication |

The default and `--output ndjson` print one compact status object. Use `--output pretty` for human text. The `--json` result carries `data.mode`, `asOf`, `paths` and `dispatch`. Times are Unix milliseconds in JSON and UTC in the display. Keep the operator clock synchronized with Warren. A report dated in the future, an expired grant or a failed refresh means permission is unknown. A report rejected on arrival stays unusable until a fresh read. A direct grant lasts at most 30 seconds from the report time. Discard any previous positive result. The server checks again on submission.

On exit 4, check which credential the CLI used. An exported `WARREN_API_TOKEN` overrides the saved login. Correct it or unset it to use the saved login. For a missing or rejected saved token, run `warren login`. The diagnostic omits token values and file paths.

The disposable callback and worker callback rows identify the configured node even when evidence is missing or invalid. This identifies the intended scope only. Disabled paths are unused. Unconfigured means no setup or record. Unverified means no observation, including the worker callback throughout rehearsal. Stale evidence has aged out or been invalidated. Healthy means the named check passed within its scope. A failed check may still show an earlier success. A connected tunnel, a successful API read and optional UpCloud access each answer different questions. None opens relay dispatch. A disposable callback proves only that diagnostic path on the indicated node. Direct mode reports the direct grant and makes no relay health claims. A direct report with relay observations is inconsistent and leaves permission unknown. If Warren returns an existing run while direct dispatch is locked, use **View existing run** to inspect it without submitting another request.

## Stage without activation

Use the repository's pinned Bun and locked dependencies, Git, OpenSSL and Linux with bubblewrap and unprivileged user namespaces. Require the namespace test to run when qualifying the host. Work outside the checkout for all inputs and outputs. Use a private empty staging directory and no real credentials for offline validation.

```sh
bun test scripts/uks/remote scripts/synthetic-worker
bun run check:ui-visual --build
bun build --target=bun src/runtime/remote/relay/service.ts --outfile "$STAGE/service.js"
bun --no-env-file scripts/uks/remote/host.ts < "$LINK" > "$STAGE/layout.json"
```

The renderer takes only a strict JSON link object. Keep even these non-secret site details private. It emits a scope digest and a map of file names to contents. Inspect the four service units and `relay.nft` in staging. Rendering installs nothing. Offline tests exercise disposable roots and network namespaces, authenticated sockets, local TLS, server admission, recovery and UI/CLI agreement. They cannot verify the installed service manager, actual firewall, overlay, credential permissions, CNI or node coverage.

| Link field | Value to independently verify |
|---|---|
| `contract` | [Public worker contract](external-worker.md#prepare-a-private-profile-offline) with the reserved callback Service IP and a dedicated callback CA |
| `apiIp`, `apiPort`, `apiCa` | Kubernetes Service IP, 16443 and its distinct PEM root |
| `peer`, `podIp`, `backend` | Tagged peer IPv4, actual single ready relay pod IPv4 and pod UID as UUID |
| `hostPin`, `policy` | Lowercase SHA-256 hex of the decoded SSH host public key blob and of the reviewed effective policy bundle. Include host rules, grants and cluster restrictions in that bundle |
| `session`, `node` | Fresh UUID per connection and private mapping of the intended diagnostic node to an integer from 1 through 9999 |
| `access`, `expiresAt` | Only `read` is accepted. Use a Unix millisecond deadline no later than credential expiry |
| `cloud` | Boolean indicating whether an independent optional UpCloud check is configured. No account credential goes to Warren or a service |

## Install only after separate authorization

1. Reserve three unused, non-login UID/GID pairs without extra groups. Stage root-owned, read-only minimal roots under `/var/lib/warren-relay/`. Include only the specified executable, loader, required libraries, minimal local identity files and empty mount points. Use a protected, clean service manager environment. Exclude home directories, build and administration credentials, SSH agents, inherited sockets, container engines, kubeconfig, database, server files, shell startup files and host environment files. Check for unexpected supplementary groups, mounts and inherited descriptors.
2. Prepare a fresh dedicated network namespace at `/run/netns/warren-relay` with loopback up. Place both Service IP /32 aliases **only** on its loopback. Supply a constrained route only to the verified overlay peer, with a working return path. No default route, forwarding, DNS, host listener or published alias. Keep the host and other namespaces unable to reach these aliases, including through fallback routes. Decline activation on route conflicts.
3. Install reviewed units under the system unit directory and the root-owned nft file at `/etc/warren-relay/relay.nft` outside the roots. Validate with the site's systemd and nft tools in an empty disposable namespace first. Reload units. Start the policy oneshot inside the prepared namespace before any role. It alone receives network administration for setup. Require all sandbox directives to take effect. Inspect effective rules and counters. Never load this table on the host or reuse an old namespace or connection table.
4. Create private setgid directories on every boot, mode 2750. Own `/run/warren-api` by UID 61032 and group 61032, with Warren in that group. Own `/run/warren-callback` by Warren and group 61033. Only the owner may create entries. The API service listens in the former and Warren in the latter, each at `worker.sock` mode 0660. Mount only the corresponding directory into each service as rendered. Never forward the ordinary Warren API. Investigate a stale socket with both endpoints stopped before removing an owned entry.
5. Install the distinct credentials below in protected, non-writable directories, readable only by the named identity. Use fresh independent 32-byte random secrets as 64 lowercase hex characters for each of the three keys named in Warren's profile. Use the same link object everywhere. No secrets in arguments, unit files, renderer inputs, logs or exports.
6. With admission off, start the isolated forwarder and API service, then the token-authenticated local Warren with the relay profile and finally the callback service. Inspect identities, active restrictions, listeners, socket permissions and effective paths. Refuse activation on any mismatch. Requalify after every restart.

| Identity | Contents and authority |
|---|---|
| Forwarder 61031 | `/usr/bin/ssh` and only [the client key and pinned known_hosts](external-relay.md#before-a-separately-approved-transport-rehearsal) inside its root. Verify the pin against the link. Only peer TCP 2222 and callback alias TCP 8443 outbound. Only API alias TCP 16443 for the local forward |
| API 61032 | Pinned Bun at `/usr/bin/bun`, staged `/service.js` and strict `/etc/warren-relay/service.json` containing `role` set to `api`, `link`, `apiKey` and short-lived `apiToken`. Only API alias TCP 16443 outbound. Validate the API IP SAN and CA. Limit Kubernetes RBAC to get on exactly the named pod in the fixed namespace |
| Callback 61033 | Same executable layout in its own root. Its service JSON contains only `role` set to `callback`, `link`, `callbackKey`, `cert` and `key`. Use an unexpired PEM leaf directly signed by the callback CA with the callback IP SAN and matching private key. Only callback alias TCP 8443 inbound. No new outbound IP connections |
| Warren | Strict private JSON at `WARREN_REMOTE_WORKER_PROFILE` with only `mode` set to `relay`, `link`, `apiKey`, `callbackKey`, and `diagnosticKey`. Warren alone has the database. The server rejects `admit`, `signingKey` and worker-capable relay profiles |

Each Unix connection authenticates both endpoints with fresh challenges, the role key, link digest and reserved run ID. The ID selects a fixed name and grants no worker authority. Each exchange carries one bounded operation. The SSH process has neither socket. The API service accepts only a named read and returns a presence flag. The callback accepts only an authenticated diagnostic challenge. It has no inbox or finalization routes.

## Verify the two paths separately

These exercises require separate authorization for the selected environment. The normal console and doctor never run them. First confirm that all three services, the verifier and Warren use the same current link. Verify the actual identity, session, backend and node independently. Do not use an operator API token for either exercise.

### Named read

As the Warren identity in the trusted release tree, select the private rehearsal profile through the environment.

```sh
bun --no-env-file scripts/uks/remote/verify-api.ts
```

The command accepts no arguments. It reads the selected relay profile, authenticates the fixed API socket, and requests one GET of the contract's pod through the isolated client with a 6.5 second channel limit. The API service enforces TLS and validates the named response. No credentials, pod contents or targets are printed. Exit zero with the named NotFound message qualifies only the read. A verified existing pod also exits zero but requires investigation and reconciliation. Failure exits one and leaves the path unverified. Never infer that an uncertain creation did not occur. Check the active session, scope, credential and observation time independently before recording anything. No evidence or admission setting is changed by this command.

### Disposable return

Use an independently controlled diagnostic client on the intended return path. Verify its network restrictions, placement and callback Service mapping separately. The offline fixture does not authorize launching a pod or changing cluster policy. Provide only a private JSON object with the same public `link` and the matching `diagnosticKey` over protected standard input. Keep the key out of the relay services, arguments, shell history, logs and exports. Do not give the client a Warren profile, kubeconfig, run bearer or channel key.

```sh
bun --no-env-file scripts/uks/remote/verify-return.ts < "$PRIVATE_DIAGNOSTIC_INPUT"
```

The client uses the configured Service address, callback CA and port 8443. It sends one authenticated GET to `/diagnostic-return` with a fresh random challenge. The TLS service forwards the proof over its authenticated socket. Warren verifies the request and authenticates the answer under a separate reply label. The client verifies that answer for this challenge and link. Neither a TLS echo nor an old answer qualifies. The local channel times out after three seconds and the client after five. Exit zero proves only this disposable exchange. Exit one leaves it unverified. The exercise issues no token and records no observation. Rotate the independent diagnostic key after the rehearsal and replace the session on credential changes.

## Record and expire evidence

A trusted operator outside the services owns the profile directory and records independent observations. Warren reads a regular file named by appending `.evidence` to the profile path. Use root ownership with a Warren-only read group and mode 0640 or server ownership and 0600. Deny writes by services or jobs. Atomically rename a complete file from the protected directory. No symlinks, additional fields, duplicate keys or files over 16 KiB. Example shape with deliberately incomplete, expired evidence follows. Substitute the renderer's exact `scope` and actual observations only.

```json
{"scope":"0000000000000000000000000000000000000000000000000000000000000000","checks":{"relay":{"at":1700000000000,"result":"healthy"},"api":{"at":1700000001000,"result":"identity","lastSuccess":1700000000000}}}
```

Record each check as `at` in Unix milliseconds and `result` of `healthy`, `failed`, `identity` or `lost`. On failure optionally preserve an earlier `lastSuccess` in the same scope. Omit unchecked rows. Synchronize clocks. Never refresh a timestamp without repeating that check. Keep the raw evidence private.

- **host** — Verify installed roots, permissions, units and effective default-deny rules. Test both allowed flows and denials from each identity, including unrelated files, sockets, aliases, remote destinations, metadata, other hosts and the normal console. Confirm Warren and a direct client cannot reach either relay listener. Verify a normal local job still works.
- **overlay** — Independently verify effective peer ownership, single direction, port and absence of additive grants, advertised routes or public exposure.
- **cluster** — Complete the [cluster checks](external-relay.md#before-a-separately-approved-transport-rehearsal) and [worker prerequisites](external-worker.md#qualification-still-pending), including effective admission, exact RBAC, storage, CNI denials, Service and backend ownership. Constrain scheduling to the verified environment. If that cannot be enforced, stay locked.
- **relay** and **api** — Verify the current pinned SSH connection and independently perform an authenticated named read through the isolated API client. Validate wrong-pin, wrong-CA and loss handling. A listener alone proves neither.
- **fixture** — Record only an independently verified disposable return on the scoped node. A worker callback remains unverified. Never supply `callback`, `preflight` or a grant.
- **cloud** — Record an independent optional account check only when configured. Do not add cloud credentials to the controller or relay services.

Observations expire at age 300,000 ms. A restart invalidates older evidence. API success also expires at the configured credential deadline. A recorded connection loss on any relay path invalidates other checks at or before that time. Optional cloud account evidence is independent. The console discards the previous read when the event stream reconnects. A failed or stalled refresh discards current status. Obtain a new read after expiry. Do not redate old observations. Warren cannot detect a change the independent issuer has not reported.

## Loss and rollback

On disconnect, suspect identity, changed topology or policy, revoke the record immediately. Stop the affected services and investigate without assuming a pod is absent. Preserve outstanding IDs, original profiles and evidence. Restore the matching direct profile to reconcile a direct run. Hold an unexpected legacy relay record for independent investigation. Do not replace, reap or retry it through this rehearsal.

For a separately authorized restart, verify the old listeners are gone. Review the peer, backend, CAs, credential expiry and effective policies again. Generate a new session and scope, replace every copy of the link, and repeat the independent checks. This read-only profile cannot authorize a job. See [the separate synthetic worker profile](relay-worker.md) for its grant and manual recovery procedure.

To roll back, withdraw observations, stop the callback, API and forwarder, remove the optional profile from Warren's startup environment and restart with the original configuration. Verify that no role listener remains. Remove only the owned mounts, units, isolated namespace, credentials and site exceptions under change control. Preserve any unresolved records and storage. Confirm the console, database and local jobs remain available and external access is disabled or back on the verified direct configuration.
