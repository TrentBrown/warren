# One supervised Codex assignment

This pilot connects the [Warren assignment service](uks-codex-assignment.md) to a native Codex app-server and a single restricted worker. It accepts one disposable button task. Installing the client leaves it idle. General prompts, private source, persistent logins, concurrent dispatch and paid usage are outside this pilot.

## Install the idle connector

On the trusted Linux host that runs the Warren project's MCP client, use a private account, trusted absolute paths without symlinks, Python 3.11+ and a new destination. Keep the path short enough for Unix sockets. The parent must belong to this user and prohibit group and world writes. From the reviewed checkout run

```sh
umask 077
agents=scripts/uks/agents
root="$HOME/.local/share/warren-codex-phase7"
python3 -IB "$agents/install_codex.py" "$root" > "$root.sha256" &&
  (cd "$root" && sha256sum -c "$root.sha256")
```

Check the manifest against the reviewed sources. The 0700 installation contains only five client files under a 0500 bin directory. Leave `active` absent. Register a project-scoped stdio MCP server named `warren_codex` through T3's MCP server management. Set command `/usr/bin/python3` and arguments `-IB` and the expanded absolute path to `bin/codex_connector.py`. Enable it without environment variables or headers. Preserve the existing review server. Read back the project entry and open a fresh Warren project session.

Check discovery of `warren_codex_submit`, `warren_codex_status`, `warren_codex_cancel` and `warren_codex_result`. While idle each call should return an unconfirmed request. During activation the client reads a private 0700 sibling directory named `active` with owner-only 0600 files `assignment` and `key`, and a same-owner Unix socket `http`. The first binding fixes the run, base, socket and bearer for that process. Retire the process between assignments. Limit the project to trusted operators. Any process running as this user can act on the service. In assignment mode the only HTTP mutations available are assignment submission and cancellation. Ordinary project dispatch is disabled.

## Offline tests

Use a trusted Linux test host with Git, Bun, Python, bubblewrap with user namespaces, Docker, Playwright Chromium and the existing [qualification worker](uks-codex-qualification.md) already stored locally. Match the Docker image ID in `supervised/rehearse.py` and the native Linux Codex 0.177.1 binary SHA-256 in `supervised/session.py`. Set `CODEX_BIN` to the actual executable and `PLAYWRIGHT_BROWSERS_PATH` to the local browser cache. Use a PATH limited to trusted tools.

```sh
bun install --frozen-lockfile
bun run ui:install
bun run build:ui
agents=scripts/uks/agents
python3 -IB -m unittest discover -s "$agents" -p 'test_*.py'
python3 -IB -m unittest discover -s "$agents/qualification" -p 'test_*.py'
for mode in delivery cancel; do
  env -i PATH="$PATH" LANG=C.UTF-8 PLAYWRIGHT_BROWSERS_PATH="$PLAYWRIGHT_BROWSERS_PATH" \
    GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 \
    python3 -IBu "$agents/supervised/rehearse.py" "$CODEX_BIN" "$mode" || exit 1
done
```

The rehearsal installs a temporary copy, refuses an incorrect prompt, calls the stdio tools, observes the same run in the real console through Playwright and checks cleanup. The native app-server receives scripted replies through an offline test responder. The local Docker executor runs the worker browser check. A Unix relay substitutes for the isolated live loopback. The human, account, network observation and UKS adapters are simulated. Success requires the exact one-file commit on a new local branch with unchanged main. Cancellation requires a held account check, no branch and no result before a simulated closure decision. These tests supply no evidence of live sign-in, provider billing, T3 project execution or UKS behavior.

## Operator prerequisites for a separate live exercise

Use a freshly authorized, monitored deployment with recovery available. The earlier scripted qualification permits and its network and recording exceptions have expired. This repository supplies an embedding API. The deployment must supply the following trusted controls independently of the client.

- Use a dedicated single writer with an external lock, a separate private ledger, clean Git configuration, immutable code, zero swap, no recording, no service restarts and an unrecorded private TTY. Bound the whole service window and each human wait. Never pass account or terminal data through T3 or Warren.
- Supply `operator.binary` and `operator.private` (the supervised Terminal). The native app-server has an empty tmpfs home, no imported credentials, a fixed ChatGPT login method and no local executor. It shares the supervisor's network namespace. Provide a **dedicated** namespace with private loopback and tightly controlled egress to required provider and control services, no ambient credentials, no untrusted listeners and no metadata access. An ordinary host network is unsuitable. Verify isolation before returning literal true from `operator.qualified()`.
- Supply `operator.cluster` as a trusted restricted profile path. Pin the signed worker, node and admission settings. Require independent isolation and recording checks, one Pod and one pull Secret at most, time-limited identities and a tested rollback with enough time before expiry. The worker receives the disposable files and an executor capability. Keep all provider credentials on the controller. Keep the registry credential confined to the separate pull owner. `operator.verify_reader()` must revalidate the private reader and return the exact approved image. Implement `operator.owner` with the restricted pull protocol's create, verify, delete and uid operations and independent receipt checks.
- Supply `operator.observe(job, uid, stage)` from an independent continuous observer. Return true only for verified admission before creation (UID absent), the exact running worker, or verified removal of that worker and pull Secret, respectively. Cache fresh observations for nonblocking calls. Latch any gap, identity change or policy drift through final delivery. Fail on unavailable evidence. A stale success cannot authorize release. Supply the matching operator-specific node topology pins before using the restricted profile.

## Supervised handoff

From the reviewed checkout create an empty private parent and use `python3 -IB scripts/uks/agents/supervised/fixture.py "$private/repo"` once. Expect base `cfe3f18009d738cb4eb40b92f79d79a8b1aed707`. Give the trusted embedding process only the reviewed agents and qualification directories on its application import path. Use the following sequence inside the deployment fence. The service and readback callbacks are deployment responsibilities.

```python
from ledger import Ledger
from supervised.pilot import supervise
from contextlib import closing

store = Ledger(private / "state", "fixture", private / "repo")
with closing(store.db), supervise(store, root / "active", operator) as trial:
    with private_service(root / "active"):
        try:
            if not trial.host.accepted.wait(120):
                raise TimeoutError()
            trial.run()
        finally:
            independent_readback(trial.host.job)
```

Start `bun --no-env-file scripts/uks/agents/supervised/service.ts "$root/active"` in a clean environment for the private service window only. Wait for the socket, use a protected local console connection and stop the service on exit. Do not expose the bearer in arguments, browser URLs or logs. Read back the job while the private service is still available, including after a submission timeout, cancellation or failure. Compare the controller ledger with the Warren run even if the submitter received no acknowledgement. Keep any conflicting or missing evidence on hold. On any exception preserve failed state and require independent reconciliation.

1. Sign in personally with the device flow on the private TTY. Check the account, plan, hosting permission and included capacity. Disable usage credits and paid fallback routes. Type `INCLUDED` only if all checks pass. The controller separately requires affirmative ordinary usage and an unexhausted reported window. This cannot guarantee future billing.
2. Use `warren_codex_submit` once in the registered T3 project with exactly this prompt, without a trailing newline.

   > Change only index.html. Replace the button's initial label pending with ready. Preserve its click behavior, formatting and final newline. Verify that clicking still changes the label to 42. Do not commit, access the network or change any other files.

3. Match the returned run ID in the console and status tool. Use cancel for a stop. Never replay an uncertain start. The operator binds one turn to the Pod UID and checks session closure, the worker's independent Playwright result and tree, then removal.
4. Verify account closure and subscription-only usage independently before typing `CLOSED`. Verify the checked tree before separately typing `RELEASE`. Missing or negative decisions block delivery. Failure after either decision still requires independent reconciliation. The account hold starts in the original request transaction, including a cancellation before reservation. Clear a failed or cancelled job’s hold only after independent closure, removal and Git checks. Read the result from T3, verify the same terminal run in Warren and check the branch, single parent, exact expected file, unchanged main and operation receipts independently.

## Restore and roll back

On any ambiguity stop intake, fence all processes, retain the spent marker, ledger, journal, profile identities and evidence privately. Check the owner account and sign out a matching leftover session. Reconcile by the recorded job and object UIDs before expiry. Confirm worker exit and removal, then pull Secret absence. Restore quotas, policies, temporary permissions and host state from verified receipts. Retire temporary credentials. Inspect Git for an interrupted publication. Never adopt an unknown object, replay a start, clear a hold by editing the ledger or publish on reconnect. Keep dispatch closed for independent recovery if any check fails.

After verified closure, stop the private service and retire its active files under the operator lock. Verify the original cluster baseline, absence of temporary access and idle client refusal. To uninstall, disable and remove only the project entry, stop its clients, verify the saved manifest and remove only that installation's files. Preserve the original review bridge and archived evidence.

## Native compatibility limits

The controller checks decoded text for UTF-8 validity, validates nested tool records and token counts, and compares command inputs across start and completion. File changes must match the latest explicit patch update or the original change list. Only recognized notifications can enter the session. The supervisor rejects unsupported methods, embedded NULs in file names or commands, and inconsistent lifecycle timestamps. A new kind of notification from the provider may therefore stop the exercise. Token counts cannot establish billing or remaining capacity.

This adapter targets the pinned client and one text turn. The thread reply, start notice and any settings update must agree on the sole worker and workspace. Only idle and active without pending input or approval are accepted. Both user message events must echo the single approved text exactly, allowing the native empty annotation list. The adapter pairs agent messages, commands, file changes, reasoning, plans and compaction. It checks the final message against the completed summary. Unrecognized item types or ambiguous evidence stop delivery. An intermediate command can fail and be corrected within the turn.

Turn timestamps have whole-second precision. Every item's start and end must fall within the reported turn boundaries, including the entire final second. The controller checks late timestamps against earlier items. Parallel tool calls may overlap.

When Codex reports a duration, Warren checks that the timestamps allow that duration. A turn must cover the interval from the first item start to the last item completion, even if a turn timestamp arrives late. Overlapping calls count once. Item timestamps are precise to the millisecond. A command may take less time than its enclosing item.

Before showing a device challenge, Warren requires a login ID, verification URL and code made of printable ASCII without whitespace. The URL must begin with `https://auth.openai.com/` and contain no backslash. An invalid challenge stops sign-in before the terminal prompt.

During device sign-in, the controller accepts a ChatGPT account notice and a routing-ready notice on either side of the successful login event through the initial capacity read. Any reported plan must match the directly verified account. Further account changes stop the job. If admission fails after sign-in begins, the controller attempts logout once while the process is reachable. A missing logout confirmation requires a personal account check.

The initial 600-second native session deadline includes personal login and handoff. A later worker connection has its own deadline. Both the direct capacity reply and any subsequent capacity notifications must report a measured window with capacity remaining. The offline responder can produce empty quota updates, and the rehearsal uses simulated account decisions. If the real provider emits an empty update the supervisor must stop and reconcile. Confirm real account behavior separately before attempting private work.
