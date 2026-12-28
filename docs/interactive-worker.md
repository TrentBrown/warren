# One supervised file task on a fresh Kubernetes worker

This opt-in extension to [the relay fixture](relay-worker.md) keeps the primary Warren server, its database and its local provider on the original host. Operators can put one interactive stage before the fixture finalizer. The operator speaks directly to unmodified Claude Code. No terminal, login form, paid API path, project checkout or second model dispatch is provided by Warren. The [offline demonstration](claude-signin-simulation.md) stays separate.

## Qualify before live use

1. Get separate rollout and spending approval. Review [Anthropic’s hosting, authentication and credential rules](https://code.claude.com/docs/en/legal-and-compliance) and confirm applicable terms for this exact installation. A personal subscription does not establish hosting permission. Use only a single eligible owner at their own terminal. Do not proceed if permission is uncertain.
2. Check [usage credits](https://support.claude.com/en/articles/12429409-manage-usage-credits-for-paid-claude-plans) and included capacity independently before launch. Require credits and paid overflow disabled for the duration, including other billing routes. Turning off auto-reload alone is insufficient. Stop on ambiguity, exhaustion, renewal, unexpected account, or a prompt for paid usage. Warren cannot verify eligibility or billing. Never supply API keys, a saved login or home directory. Do not modify the binary or its authentication options.
3. Use an isolated build context with only [Dockerfile](../scripts/uks/interactive/Dockerfile), [session.py](../scripts/uks/interactive/session.py) and the independently verified official Linux x64 executable named `claude`. Pin and verify the vendor release, checksum, provenance and Python 3.12+ slim base including CA certificates and runtime libraries. Build on Linux amd64 with `docker build --network none --build-arg BASE="$PINNED_BASE" --build-arg CLAUDE_SHA256="$VERIFIED_SHA256" .`. Check the installed binary hash and supported options, non-root read-only startup, licensing, files, absence of credentials/customizations and actual memory limits before release. Review, sign, publish privately and qualify all three images and their reader independently. No prior synthetic-only registry exception carries forward.
4. Require Kubernetes support for `supplementalGroupsPolicy: Strict` on every eligible node and Linux support for opening a process descriptor for the exec peer under the enforced seccomp profile. Confirm UID/GID 1000 and no extra groups. Refuse scheduling or connection if unsupported. Follow the [per-run proxy procedure](interactive-egress.md) to independently qualify a dedicated private [CONNECT proxy](https://code.claude.com/docs/en/network-config) at the configured IPv4 address on TCP 3128. No authentication material in its URL. Require access only from the intended worker, only to the reviewed provider hostname list on TLS 443, with certificate validation, no interception or content logging. Deny IP literals, non-provider hosts, private and metadata addresses including after DNS resolution, arbitrary ports and alternate routes. The proxy rule applies to the whole Pod including the fixture stages. It selects the dedicated proxy namespace and the matching run label together on TCP 3128. The client still connects to the verified proxy IP. No other egress beyond the original callback. Enforce default denial outside the Pod and test allowed and forbidden paths from equivalent Pods, including DNS and direct Internet denial. Verify the effective destination after network translation. Stop if the native version cannot use the proxy.

   **Verify the proxy before dispatch and throughout the run.** The selector allows every matching Pod. Block additional workloads and label spoofing in the dedicated proxy namespace. Confirm that exactly one Pod matches the run label and that its UID and IP match the original proxy. Keep dispatch locked if these checks fail. If the match changes, the UID or IP changes, or you lose control of workloads or labels, stop immediately and follow the cleanup procedure below.

5. Verify no swap exposure, user data capture, terminal recording, privileged sidecars, admission mutation, debug access or concurrent operators. Trust the cluster and host administrators. Direct exec is powerful. Use an independent trusted terminal and short-lived operator access with only the required named Pod read and exec scope. Forbid other actors and enforce restrictions on container and command separately where needed. Kubernetes RBAC alone does not limit the command or container. A Pod reader can see the callback credential. Do not print the Pod or share that access. Warren and the relay get no exec permission.

## Select one task

Follow the [relay procedure](relay-worker.md) including a new run ID, disposable marked Git fixture in success mode, signed immutable images, current evidence, short grant, once-only dispatch and immediate relock. Add the following fields **inside the worker contract** before generating policy and computing link scope. Replace the example digest and address. Keep the same private registry parent and distinct digests.

```json
{
  "pullSecret": "worker-pull-a",
  "interactive": {
    "image": "ghcr.io/example/warren-interactive@sha256:4444444444444444444444444444444444444444444444444444444444444444",
    "proxyIp": "10.0.0.10"
  }
}
```

Verify admission status has observed the generation without warnings, positive template and negative mutations in server dry runs, and the role, quota and effective namespace policies before granting. No trial under direct or rehearsal access. The durable fixture uses the existing synthetic worker ID for ownership, with agent name `warren-interactive`. The generic fixture action creates the Pod. It cannot sign in or send the task. Keep supervision and evidence renewal running while at the terminal.

## In the operator terminal

1. Independently compare the approved cluster context and server CA, run, namespace, Pod name, current owner UID from Warren, image digests, current running `interactive` init status, zero restarts, no deletion and synchronized clocks. Use the UID of the Pod, not the node. Obtain `START` by converting **that Pod's status.startTime** to whole Unix seconds. Use a trusted clock and the original observation. Never substitute the current time. Stop on replacement or a mismatch. Do not enter a secret until the approved native prompt appears.
2. From a private terminal outside Warren and agents, use the exact verified values and fixed command below. The exec client connects directly to Kubernetes. No shell, stdin piping, session capture or forwarded browser credentials.

```sh
kubectl --context "$CONTEXT" -n warren-external-workers exec -it "$POD" -c interactive -- \
  /usr/local/bin/python3 -IB /opt/session.py open "$RUN" "$UID_OF_POD" "$START"
```

3. In the native CLI complete interactive sign-in yourself using the browser instructions. Keep links and codes private. Verify the subscription account and included usage again before sending the task. The launcher requires native `--restricted` mode to confine file tools to the task directory and requests only Write as a built-in tool. Normal permissions remain. Do not approve extra tools, access outside the task directory or configuration changes.
4. Ask Claude to **reverse the twelve characters after the run ID prefix**. Supply the actual run ID. Ask for only the reversed suffix followed by one LF in `answer.txt` in the current directory. Watch the native write and verify its content. Log out through the native interface and exit normally. If logout interrupts completion, treat it as a failed trial. A second connection cannot resume the task.
5. The init process admits one terminal through a local socket. The interactive stage has 420 seconds from its start and must finish before 480 seconds from Pod start, whichever comes first. The operator supplies the trusted start time. This leaves a target of 120 seconds within the 600-second Pod budget. With no claim the wait ends after 420 seconds or earlier Pod termination. The answer and user home stay in an init-only memory volume for the Pod lifetime. The waiter checks the launcher process has exited before returning. A clean native exit and exact regular answer file let init finish. No answer bytes enter the commit.

## Verify and close

Require the original Pod UID, both successful init statuses, pinned image identities, human observation of the native task and subscription route, authenticated result, the ordinary single-commit fixture receipt and independent parent and exact diff verification. The Git receipt comes from the unchanged synthetic finalizer. Neither it nor a zero exit proves model activity or billing. Keep only non-sensitive outcomes. No provider transcript, account details or login material.

On failure, interruption, uncertainty or expiry relock immediately, cancel and reconcile the original run per the relay procedure. Never redispatch to recover it. Preserve uncertain ownership. Confirm UID-scoped removal and absence, process termination, memory volume disposal, removal of temporary pull and exec access, proxy and policy rollback, retained disk handling and primary restoration. Confirm logout and revoke residual sessions using the provider account controls independently, including after crashes. Treat unconfirmed revocation as an incident. No reuse. The default path omits the interactive section after verified drain.

## Offline checks

Run `bash scripts/uks/interactive/smoke.sh` to build and exercise the image recipe with a disposable executable and no provider access. Run `python3 -IB scripts/uks/interactive/test_session.py` on Linux with Python 3.12+ and `bun test scripts/uks/remote scripts/synthetic-worker`. A PTY double exercises the terminal and local protocol. The relay suite substitutes local processes for Kubernetes scheduling. These checks do not use a subscription, publish an image, prove live enforcement or approve deployment.
