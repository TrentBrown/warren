# Isolate a single external worker on the operator host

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
| 0 | Dispatch was permitted at the recorded time |
| 1 | Locked, disabled or unusable status |
| 2 | Usage error |
| 3 | Connection, response or configuration error |
| 4 | Missing or rejected operator authentication |

The default and `--output ndjson` print one compact status object. Use `--output pretty` for human text. The `--json` result carries `data.mode`, `asOf`, `paths` and `dispatch`. Times are Unix milliseconds in JSON and UTC in the display. Keep the operator clock synchronized with Warren. A report dated in the future, an expired grant or a failed refresh means permission is unknown. A report rejected on arrival stays unusable until a fresh read. A direct grant lasts at most 30 seconds from the report time. Discard any previous positive result. The server checks again on submission.

On exit 4, check which credential the CLI used. An exported `WARREN_API_TOKEN` overrides the saved login. Correct it or unset it to use the saved login. For a missing or rejected saved token, run `warren login`. The diagnostic omits token values and file paths.

The preflight, disposable callback and worker callback rows identify the configured node even when evidence is missing or invalid. This identifies the intended scope only. Disabled paths are unused. Unconfigured means no setup or record. Unverified means no observation, including the worker callback before a worker returns. Stale evidence has aged out or been invalidated. Healthy means the named check passed within its scope. A failed check may still show an earlier success. A connected tunnel, a successful API read and optional UpCloud access each answer different questions. None independently opens dispatch. A disposable callback proves only that diagnostic path on the indicated node. Direct mode reports the direct grant and makes no relay health claims. A direct report with relay observations is inconsistent and leaves permission unknown. If Warren returns an existing run while direct dispatch is locked, use **View existing run** to inspect it without submitting another request.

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
| `session`, `node` | Fresh UUID per connection and private mapping of the qualified worker node to an integer from 1 through 9999 |
| `access`, `expiresAt` | `read` for a named read only or `fixture` for the scoped synthetic controller. Use a Unix millisecond deadline no later than credential expiry |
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
| API 61032 | Pinned Bun at `/usr/bin/bun`, staged `/service.js` and strict `/etc/warren-relay/service.json` containing `role` set to `api`, `link`, `apiKey` and short-lived `apiToken`. Only API alias TCP 16443 outbound. Validate the API IP SAN and CA. Require named read-only RBAC during read rehearsal |
| Callback 61033 | Same executable layout in its own root. Its service JSON contains only `role` set to `callback`, `link`, `callbackKey`, `cert` and `key`. Use an unexpired PEM leaf directly signed by the callback CA with the callback IP SAN and matching private key. Only callback alias TCP 8443 inbound. No new outbound IP connections |
| Warren | Strict private JSON at `WARREN_REMOTE_WORKER_PROFILE` with only `mode` set to `relay`, `link`, `apiKey`, `callbackKey`, `signingKey` and `admit` set to false. Only Warren has the run signing key and database |

Each Unix connection authenticates both endpoints with fresh challenges, the role key, link digest and run. Only one bounded operation is accepted. The API role constructs the fixed pod and handles named reads, telemetry and UID-conditional removal. The callback role accepts inbox, finalize intent and finalize result. Warren rechecks the run bearer, attempt, live identity and state. The SSH process has neither socket.

## Verify a named read before the first worker

Only with separate authorization, run the following one-shot check as the Warren identity from the trusted release tree with its protected profile selected. Keep admission closed. Start with `access` set to `read`. Repeat with the scoped fixture identity after a separately approved profile change. This check is independent of doctor, polling and worker history.

```sh
bun --no-env-file scripts/uks/remote/verify-api.ts
```

The command accepts no arguments. It reads the selected relay profile, authenticates the fixed API socket, and requests one GET of the contract's pod through the isolated client with a 6.5 second channel limit. The API service enforces TLS and validates the named response. No credentials, pod contents or targets are printed. Exit zero with the named NotFound message qualifies only the read. A verified existing pod also exits zero but requires investigation and reconciliation. Failure exits one and leaves the path unverified. Never infer that an uncertain creation did not occur. Check the active session, scope, credential and observation time independently before recording anything. No evidence or admission setting is changed by this command.

## Qualify the first return path independently

Keep production admission closed. This step requires a separately authorized equivalent test environment and an independent verifier supplied by the site. Warren does not provide a live verifier or start this test. If there is no approved verifier or the environment cannot establish equivalence, leave `preflight` absent. A disposable HTTP response, including a refusal from the real callback listener, cannot qualify the worker path.

1. The issuer records the current renderer scope, session UUID, backend UID, worker image digests, node number and the private mapping to the actual node UID. Verify the live peer, pin and single selected backend. Generate a fresh, single-use challenge for just this session and node with a deadline shorter than the evidence window. Keep the challenge, mapping and audit records private.
2. In the equivalent environment, have the independent verifier operate a test-only callback receiver in the equivalent isolated callback role and an isolated test inbox behind the authenticated local channel. Use the reviewed callback code, certificate policy, Service identity, transport topology and effective policy of the intended path. Give the test inbox only its own short-lived, challenge-bound test identity. It must accept a single authenticated inbox request and return a signed receipt. Keep production Warren, its sockets, database, run bearers and signing keys outside this test. Never add a test route to the production listener.
3. Independently compare effective admission, worker and relay labels, service accounts, scheduling constraints, node UID, image digests, network policies, translation, peer restrictions, trust and host sandbox against the selected environment. Record all differences. Only isolated test identities and the test inbox may substitute for their production counterparts. Require a verified mapping to the current session, backend and policy digest. Reject an unverified substitute, a different node or a topology change.
4. Under that separate authorization, run the approved equivalent worker client on the selected node with the same restrictions. Authenticate the callback IP SAN and chain, then make the single inbox request with the verifier's challenge-bound test bearer. Verify that the independent inbox authenticated the correct role and bearer and that the client received the matching signed receipt over the return path. Verify refusal for a wrong identity and a repeated challenge. The verifier attests the challenge, observed node UID, equivalent policy, original scope, session, backend and completion time with its own trusted signing identity.
5. The issuer independently validates the attestation and receipt against the pinned verifier identity, current scope, node mapping and unused challenge. Recheck that the original session and backend stayed unchanged throughout. Retire the test identity and remove only the test resources. Record `preflight` as healthy at the observed completion time only after all checks pass. On failure record the failed observation and keep admission locked. Leave `callback` unverified until the actual worker authenticates. Repeat for any new session, node, policy or expired observation.

## Issue and revoke evidence

A trusted operator outside the services owns the profile directory and records independent observations. Warren reads a regular file named by appending `.evidence` to the profile path. Use root ownership with a Warren-only read group and mode 0640 or server ownership and 0600. Deny writes by services or jobs. Atomically rename a complete file from the protected directory. No symlinks, additional fields, duplicate keys or files over 16 KiB. Example shape with deliberately incomplete, expired evidence follows. Substitute the renderer's exact `scope` and actual observations only.

```json
{"scope":"0000000000000000000000000000000000000000000000000000000000000000","checks":{"relay":{"at":1700000000000,"result":"healthy"},"api":{"at":1700000001000,"result":"identity","lastSuccess":1700000000000}}}
```

Record each check as `at` in Unix milliseconds and `result` of `healthy`, `failed`, `identity` or `lost`. On failure optionally preserve an earlier `lastSuccess` in the same scope. Omit unchecked rows. Synchronize clocks. Never refresh a timestamp without repeating that check. Keep the raw evidence private.

- **host** — Verify installed roots, permissions, units and effective default-deny rules. Test both allowed flows and denials from each identity, including unrelated files, sockets, aliases, remote destinations, metadata, other hosts and the normal console. Confirm Warren and a direct client cannot reach either relay listener. Verify a normal local job still works.
- **overlay** — Independently verify effective peer ownership, single direction, port and absence of additive grants, advertised routes or public exposure.
- **cluster** — Complete the [cluster checks](external-relay.md#before-a-separately-approved-transport-rehearsal) and [worker prerequisites](external-worker.md#qualification-still-pending), including effective admission, exact RBAC, storage, CNI denials, Service and backend ownership. Constrain scheduling to the verified environment. If that cannot be enforced, stay locked.
- **relay** and **api** — Verify the current pinned SSH connection and independently perform an authenticated named read through the isolated API client. Validate wrong-pin, wrong-CA and loss handling. A listener alone proves neither.
- **fixture**, **preflight** and **callback** — Keep disposable diagnostic returns separate. Independently verify the equivalent worker environment on the selected node, with the same effective identities, network restrictions, Service, TLS and authenticated return path, before recording preflight. A generic disposable return cannot substitute. Record worker callback success only after an actual authenticated return for this run.
- **cloud** — Record account access independently if configured. Failure is informational.

Only current healthy host, overlay, cluster, relay, API and preflight observations, no current failed return check, unexpired fixture access and a separately authorized `admit: true` can open a new grant. Before the first dispatch, a worker callback success, even a previous success on a stale or failed observation, contradicts the unused run ID and blocks submission. Only a matching run with a recorded pod identity can report a worker callback success. Its timestamp must fall between run creation and the earlier of run completion or confirmed pod removal, including those boundaries. This also applies to retained successes. A disposable return remains independent of worker authentication. Reload after profile edits and issue new observations after startup. Evidence expires in five minutes or becomes unusable on scope change, restart or observed channel loss. After a confirmed API connection loss, repeat checks taken at or before the loss. The server rechecks before insert and before create. Pending work and a consumed run ID stay locked.

Continue rechecking and renewing the recovery observations throughout the worker lifetime, including callbacks, finalization and cleanup. If proof expires, Warren refuses the next protected operation. The synthetic worker requests inbox approval once. If that request fails, the worker exits before starting the child and the pod does not restart. Evidence renewal enables Warren to reconcile the original attempt and clean up its pod. It cannot resume an exited worker or restore a consumed grant. Never resubmit the run.

If proof lapses during inspection, Warren can retain a verified UID or pod exit without marking the run as running. Requalify before relying on progress or attempting cleanup. A confirmed pod exit is retained across interrupted sampling and restart. If cancellation reports that exit, restore the same run and fresh proof so reconciliation can record the failure before removal. A submission withheld before transmission also consumes the row. Keep it blocked and follow the audit procedure for unresolved creation.

The issuer must revoke the record immediately on loss, restart, changed policy, identity, node or topology. Warren cannot detect unreported external changes. Close admission, rotate the session, verify the new link and pins, reload all endpoints and repeat checks. Do not reuse proof from the previous session. If these controls cannot be maintained, leave admission off.

## Recover and roll back

After a disconnect or uncertain create, preserve the original row, attempt, signing key, contract, API address, port and trust. Do not switch modes or submit again. Restore the original profile with admission off and fixture access. Requalify changed transport, including new backend, peer, pin and session. Fresh host, overlay, cluster, relay and API proof permits reconciliation while dispatch stays locked. Follow [refusal and cleanup rules](external-worker.md#when-creation-fails). A missing response or an unknown UID cannot prove removal. Leave unresolved work blocked.

After verified drain, UID cleanup and storage detach, revoke proof and stop callback, API and forwarder. Remove the profile from Warren's startup environment and restart it in ordinary mode. Stop the policy service, remove only owned socket entries, isolated namespace, units, roots and credentials, and reload the manager. Follow [transport rollback](external-relay.md#failure-and-rollback). Verify listeners and grants are gone, storage retained, local jobs unaffected and external dispatch disabled. Offline rollback only removes the disposable staging directory.
