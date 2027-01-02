# One Codex assignment through Warren

This opt-in integration connects the T3 stdio client to the same Warren service and Runs database as the console. It is for a dedicated, supervised instance and a disposable repository. A live subscription transport, approved UKS driver, installation and cluster permission are separate operator prerequisites. No default deployment is changed.

See the [supervised Codex pilot](uks-codex-supervised.md) for project installation, the native session and a disposable worker rehearsal.

## Local rehearsal

The following commands use a Linux Warren checkout with Bun, Python 3.11+, Git and Playwright Chromium available.

```sh
bun install --frozen-lockfile
bun run build:ui
WARREN_ASSIGNMENT_CONSOLE_TEST=1 bun test scripts/uks/agents/assignment.test.ts
python3 -IB scripts/uks/agents/test_assignment.py
```

The rehearsal starts a disposable authenticated HTTP service on a private Unix socket. It invokes the MCP executable over stdin and stdout, reads the actual console with Playwright, interrupts observation and restarts the service against the same database. A successful run delivers one checked file on a local branch. A second run cancels before publication. The app-server responses and the worker are test doubles. This exercises neither a running T3 installation nor live inference or UKS. The [earlier worker exercise](uks-codex-qualification-result.md) used scripted responses and a different entry point.

## Operator contract

Use a dedicated non-root service account with private directories on trusted local storage, umask 077, one Warren writer and one controller. Restrict access to this account and its sockets. Do not run repository commands, the model's tools or untrusted extensions as this user. The MCP process holds the Warren operator bearer. Use it only on a trusted host and never expose its files or process to a worker. Do not use a shared or public Warren instance.

The operator embeds the following API from an immutable installation of `scripts/uks/agents` on a trusted Python import path. The example shows the sequencing. Values and callbacks come from the supervisor. No agent or HTTP client can supply a driver, transport, credential, approval or file path.

```python
from assignment.channel import Host, listen
from assignment.operator import Admission, execute
from ledger import Ledger

store = Ledger(private_state, project, disposable_repo)
approval = Admission(run=run_id, base=base_commit, prompt=approved_text,
                     subscription_only=subscription_checked,
                     capacity_confirmed=included_capacity,
                     paid_fallbacks_off=paid_routes_disabled, isolated=isolation_verified)
host = Host(store, approval)
with listen(host, control_socket):
    profile = dict(socket=str(control_socket), **approval.profile(host.job))
    start_private_warren(profile)
    try:
        if host.accepted.wait(operator_timeout):
            execute(host, driver, connect, confirm)
    finally:
        wait_for_warren_readback_or_reconcile()
```

The supervising application must keep the endpoint available on exceptions too. Run execution in the main thread. Use a fresh Warren run ID, the exact clean repository HEAD and the approved UTF-8 prompt. Never reuse IDs. A staged host already has a pending ledger row, keyed by run ID within the project and repository. Staging never provisions a worker. Refusals leave this row unchanged. A timed-out wait does not prove a request was never sent. Disable intake, check both stores and cancel the exact pending job before retiring it.

- Implement the [controller driver contract](uks-codex-controller.md) for one disposable worker. Creation must bind the immutable Pod UID. All shell, file, test and browser work stays there. Independently check the returned tree and verify removal and provider teardown. The earlier scripted driver only accepts its fixed fixture. It is unsuitable for arbitrary implementation work.
- Supply `connect(uid, stopped)` as a bounded context manager for a freshly isolated, personally authenticated native Codex app-server. Initialize its remote executor for that UID and disable local fallback before yielding. Require a verified subscription session with no API keys or charged routes. Expose `environment` equal to the UID, `subscription_only` and `remote_only` true only after verification. Implement `rpc(frame)` for a matched reply and `read()` for one notification, with bounded frames and a total turn deadline. Forward the matching turn/started and turn/completed notifications in order. Intermediate command failures can be recovered by the model. The independent final tree check is mandatory. Monitor stop during blocking calls as well as between them, on the ledger owner thread. Abort on unhandled requests or lost transport and fence processes on context exit. The integration supplies thread and turn routing. The host is trusted to enforce these controls and billing. The flags alone cannot prove them.
- Require private operator decisions for `confirm(stage, job, proof)`. CLOSED confirms actual session closure and covered usage. RELEASE authorizes local Git delivery of the checked tree. The last ledger check wins a cancellation race. No automatic push, merge or publication from a recovered branch.

## Service and T3

Give the private Warren process the JSON profile above in `WARREN_CODEX_ASSIGNMENT` and use `WARREN_BIND_SOCKET` pointing at a separate private HTTP socket. Supply an explicit private `WARREN_API_TOKEN` matching the MCP token file before startup. Automatic token creation is disabled for this profile. Use token authentication, the local default runtime and no remote fixture profile. Expose the console only through trusted operator access to this service. Keep configuration out of the worktree. The profile includes runId, job, base, digest and socket. Its digest commits to the exact prompt, which remains with the operator. The endpoint verifies the binding before submission.

Configure a dedicated T3 stdio MCP server with the following argument order using the operator's absolute paths. The token file must be a private regular file owned by the service account. The command line contains its path only.

```text
python3 -IB /installed/scripts/uks/agents/codex_mcp.py HTTP_SOCKET TOKEN_FILE RUN_ID BASE_COMMIT
```

Call `warren_codex_submit` with only the approved prompt. The client sends its SHA-256 to authenticated POST /runs with placement kubernetes, assignment codex and the pinned runId and base. The 201 response includes the run and a logical sandbox handle with the run ID and remote workspace `/work/A`. Warren records the job before signaling the host. Identical requests return the original row. Open Runs and select warren-codex. The existing console labels this projectless worker as a disposable Kubernetes fixture. Follow progress there or with `warren_codex_status`. Use `warren_codex_cancel` or the console Cancel button. A cancellation request alone does not prove removal. After success use `warren_codex_result` for the base, branch and commit. All three follow-up tools take no arguments.

After loss of the client, server observation continues. After a server restart restore the exact profile. A new server only observes existing rows. An unconfirmed handoff may require a manual check even with a pending host. Never resend a start by hand. Keep uncertain cleanup held. Confirm outstanding account checks only after independent closure and usage checks. If the host is lost, preserve the ledger, controller records and any branch, lock dispatch and reconcile independently. No recovery path grants publication. Only retire the host and profile once both sides agree on the terminal result and cleanup.

## First live acceptance

Before deployment obtain a separate decision covering the actual controller, network, session, recorded data and temporary access. Verify subscription hosting and capacity, disable usage credits and all paid fallback, and verify worker isolation, bounded cancellation, private image and rollback. No synthetic-only exception carries over. First exercise the installed T3 connector against the actual console with harmless input. Then run one supervised implementation prompt on disposable source. Observe the same run ID in T3 and Warren, verify worker identity, checked tree, Playwright outcome, delivered Git branch and unchanged main. Independently confirm removal, account closure, included usage and restored permissions. Test cancellation separately before considering concurrency or private repositories.
