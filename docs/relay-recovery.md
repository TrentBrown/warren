# Recover a read-only relay on a Linux host

This optional adapter connects the [persistent relay supervisor](persistent-relay.md) to a trusted local operator. Warren stays on the host. Each approved maintenance window permits one recovery. A second loss requires isolation and operator reconciliation. **Worker dispatch stays locked.**

Nothing starts automatically. The repository supplies the adapter, journal, watchdog command and disposable test bridge. The privileged site bridge, restart interlock, loss detector and independent timer require separate implementation, review and installation on the host. The fixture cannot control a real service. Do not install it.

## Test offline

From the checkout with pinned Bun, locked dependencies, OpenSSL and curl with Unix socket support on Linux, run the following command.

```sh
bun test scripts/uks/remote/recovery scripts/uks/remote/reconnect.test.ts
```

Tests use private temporary files, a synthetic primary, local Unix sockets and child processes. The operator test preloads disposable paths in fresh Bun processes and runs the actual entry point. The test bridge serializes simulated effects against the journal and models the hold, fencing, installation and release. An independent fixture timer enforces missed checks with a controllable schedule clock while approval and evidence expire on real time. Tests suspend, resume and kill real processes. A disposable HTTPS client checks the simulated node assignment and connects over a private Unix socket with the pinned callback address and CA. Service operations and cluster placement remain simulated. They exercise authentication, contention, a killed owner and expiry. They provide no live service, cluster or network evidence.

## Before installation

Require a separately authorized window, the [host controls](relay-host.md) and the [storage and activation checks](persistent-relay.md). Verify one encrypted identity volume, exclusive write, managed driver compatibility, issuer restrictions, peer and endpoint ownership, both diagnostic paths and effective network denials. Require positive release or independent fencing before moving a writer. Do not force-detach a lost node.

Use a dedicated trusted operator account separate from Warren and all relay roles. Run pinned code with a clean environment, no core dumps, private filesystem permissions and a synchronized Linux clock. Restrict writes to the operator. Secure the entire ancestor chain and prevent replacement, rollback or concurrent remount of the following paths.

- Use a private 0700 local directory at `/var/lib/warren-recovery`. SQLite must support reliable local locking and sync. Keep `recovery.db` and its journal outside backups that can be restored over live authority.
- Supply the real primary database directory as a protected read-only mount at `/var/lib/warren-recovery/primary`, including its current SQLite sidecars. Verify a coherent read-only view of `warren.db` and WAL. An exported snapshot cannot qualify. Only this single SQLite topology is supported.
- Supply `approval.json` in the private directory as an operator-owned 0600 regular file. Its exact keys are `previous` (prior approved read-only [link](relay-host.md)), `identity` (installation and volume UUIDs plus overlay device ID as installation, volume and device), and `nodes` (distinct permitted node numbers including the prior node). Bound previous.expiresAt by the approved maintenance window, credentials and device check. Include no keys. Do not edit the journal.
- Pin an operator-only bridge at `/usr/local/libexec/warren-recovery-bridge` and restrict it to this installation. Provide access to the authenticated API socket at `/run/warren-api/worker.sock`. Never give the helper or journal to a relay role.
- Independently monitor the adapter and enforce isolation even if an operator process, timer, state volume or the whole host fails. Treat stopped or traced owners as lost. Require safeguards against orphaned helper descendants and automatic service restarts. Test abort at every transition including a lost commit acknowledgement.

## Operation

Invoke `bun --no-env-file scripts/uks/remote/recovery/operator.ts` from the trusted checkout followed by exactly one verb. Do not pass a path or credentials. Protect invocation with host authorization.

1. Use `arm` once after private approval. This creates the journal exclusively and records a random generation and the previous binding. Never initialize over an existing record. The site independently pins the same window and prior binding.
2. Use `watch` from a separate supervised timer before enabling loss handling and throughout the window. A healthy watch reports `guarded` without extending authority. A watch spanning a forward phase transition must check the new phase before reporting success. Arrange checks at least every second, with independent enforcement of exact deadlines and a fail-safe for missed checks. Never rely on timer cadence for expiry.
3. On confirmed transport loss, invalidate outstanding evidence at the site immediately and invoke `loss`. The adapter claims the generation once, records the Linux PID, process start and boot identity, and bounds work to 60 seconds or the remaining window. A competing recovery gets `busy`. A new loss after success isolates the active generation. A loss during recovery must also trip the independent bridge interlock.
4. A successful attempt reports `reconnected`. Inspect the authenticated console and scoped evidence. The adapter keeps the hold through publication, records the new link durably as `bound`, requests release, then records `active`. Before reporting success it requests a fresh `watch` for that active binding and rechecks the journal and deadline. A refusal or an ambiguous reply triggers isolation. It caps evidence by the earliest applicable observation, credential, device and attempt deadlines. The 30-second freshness check is inclusive. The bridge must remove evidence and isolate the transport at the exclusive deadline even if the normal display cache would tolerate older checks.
5. `stopped` means confirmed isolation. `cleanup-unconfirmed` means preserve the fence and investigate. Both and `busy` exit 1. Exit 2 indicates an unusable command or unconfirmed state. Isolate independently on failure. If the journal becomes unreadable, use the independent site record to fence that generation and withdraw only its matching publication. Preserve any replacement and leave primary services alone. No operator command attempts enrollment, dispatch or a second recovery using a spent generation.

## Local bridge contract

The adapter executes the fixed file directly without arguments or a shell. One private UTF-8 JSON request arrives on stdin, limited to 128 KiB. Reply with one JSON object of at most 64 KiB on stdout, empty stderr and exit zero. Close the pipes promptly. Each request has an eight-second ceiling, shortened to the remaining deadline except for isolation. Read-only API exchange has a separate 6.5-second bound. Timing is Unix milliseconds. Check authority independently at the point of every effect.

Echo exactly `generation`, `installation`, `prior` (current journal link digest), `action`, `challenge` and `deadline`. Replace `data` with `at` (fresh completion time) and `value`. Reject unknown, replayed, expired or out-of-order operations. Do not log input, secrets, responses or raw errors. The bridge must atomically bind the generation to the approved prior installation and reject retired generations, including delayed work after cancellation. Use the old journal scope through publication. Accept the new scope only after durable binding and only if it matches the staged installation. Persist fences across restarts. Authorize isolation by generation even if a publish acknowledgement is missing and the journal still names the previous scope.

| Action | Physical requirement and reply value |
|---|---|
| withdraw | Withdraw the old evidence, block the old transport and verify retirement of its authority. Return true. Leave local work alone. |
| hold | Hold exclusion across every intake, schedule and local launch path, including in-flight work and automatic restart. Verify process and queue inventory, backup recoverability and preservation of unpublished work. Return only intake, scheduler, launches, restart, backup, workspaces and idle, all true. The adapter additionally checks SQLite under the hold. It refuses nonterminal or worker-bound runs and even historical entries in plan_runs, triggers, run_inbox or run_steers. Never purge records to pass. |
| retire | Reconfirm the same hold. Stop the old isolated services and primary gracefully. Verify exit, listener and socket retirement and preserved local work. Return true. |
| observe | Independently inspect the qualified [ownership record](../scripts/uks/remote/recovery-proof.ts). Return that fresh record with its own observation time. Only confirmed temporary absence before activation can return the string pending. |
| install | Recheck the hold, existing approved installation, live owner, time and pins. Atomically stage the new layout and separate primary, api and callback inputs. Protect the three independent keys. Supply the reader credential to the API role and TLS identity to the callback role locally. Validate each profile and start the isolated services and primary under the hold. Verify the pinned tunnel. Return true. |
| health | Verify the supplied scope against the active binding. Return scope plus held, tunnel, console, database and service, all true. Independently verify current ownership and local health. |
| return | Deliver only the scoped diagnostic path and token through the authorized disposable client on the exact node. Perform a fresh GET with the approved CA and target, no redirect or fallback. Return status 200, validUtf8 true and the actual response text. The adapter verifies the answer itself. No diagnostic key goes to the helper's forwarding client. |
| publish | Atomically verify the held window, live binding and deadlines. Publish only the supplied evidence beside the primary profile with protected ownership. Enforce validBefore separately. Verify publication and safe local health. Keep intake closed. Return true. Missing acknowledgement triggers isolation under the hold. |
| release | Require durable bound state for this generation and exact new scope, publication, live health and valid deadlines. Only then restore intake and return true. On acknowledgement loss the adapter requests isolation. Preserve any newly admitted work. Never restart over it. |
| watch | Check independent supervision, generation, hold when required and applicable live authority for the supplied phase. Return true only while safe. If the requested phase has advanced in the same generation, return the string `changed` for a fresh watch. Never renew. |
| isolate | The journal distinguishes a pending fence from an issued isolation. Only the transaction that records `isolating` may issue this request. Overlap reports unconfirmed until settled. A dead or overdue isolation owner latches uncertainty. Never retry automatically. Fence first. Invalidate evidence and drain only that generation's relay, including partially installed state. Without a confirmed hold leave Warren untouched. If a hold exists, verify safe local operation or perform approved rollback under exclusion before releasing it. Return isolated, withdrawn and localSafe, all true only after confirmation. Make this operation idempotent. |

The adapter repeats the observation before installation and after both diagnostics. The API service must confirm named absence. A valid return proves the disposable path only. A missing, stale or contradictory observation, wrong reply, detected clock reversal or uncertain shutdown stops the attempt.

## Reconcile and roll back

Keep the independent fence until cleanup is confirmed. Inspect the last binding, current processes, database, workspaces and actual site state. If a restart is needed obtain a new idle window, preserve the current installation and use the [host rollback procedure](relay-host.md#loss-and-rollback). Do not restore retired keys, old evidence or an earlier authority database. Only after every caller is stopped and the site has permanently revoked that generation may an operator archive the journal and stage new approval from a verified binding. Keep the bridge disabled if the site cannot enforce these obligations.
