# Embedding the Warren Codex controller

Warren can coordinate one Codex conversation per assignment across a T3 provider host and a direct client. The controller library owns admission, routing decisions, activity history, verification and publication. A trusted host owns processes, provider policy and transport. This is an opt-in integration boundary. No launcher, credential, provider instance, MCP tool or live cluster driver is installed by this change. The [supervised terminal procedure](uks-agent-sessions.md) remains the deployed-path alternative.

## Host contract

Run the trusted host outside the project and worker, with a private operator-owned directory (0700), umask 077 and the trusted scripts/uks/agents directory on Python's import path. Use a local filesystem with working SQLite and flock semantics. Use one ledger connection per owner thread and serialize calls on each connection. Use the same ledger root and limits across projects and manual sessions. The host authenticates callers and binds the actual T3 provider instance, project, repository and client identity to a server-side job. A job ID or client label alone is not authorization.

The following illustrates the Python API inside that host. The host supplies the deployment-specific objects in the example. Never accept those objects or control-plane arguments from a model.

```python
from codex_controller import Checked, NeverCreated, Removal, own, request
from codex_history import replay
from ledger import Ledger

store = Ledger(private_root, project, repo)
job = request(store, opaque_request_id, approved_commit)
with own(store, job, driver) as owner:
    owner.start(operator_limits)
    client = owner.attach("t3")
    # Use the frame protocol below, then stop the client transport.
    serve_provider(client)
    client.detach()

events = replay(private_root, project, repo, job, 0)
with own(store, job, driver) as owner:
    client = owner.attach("direct")
    serve_direct(client)
    client.detach()
    result = owner.deliver(confirm)
```

Choose a fresh random request ID for each intended assignment. Request, worker generation and Codex thread and turn IDs use 1–128 ASCII letters, digits, underscores or hyphens. Keep prompts and account data out of identifiers. The host stores the mapping to its T3 thread outside the journal and pins the per-job provider instance before dispatch. Duplicate requests fail without adding another job. Use the recorded job for status. A capacity refusal leaves it pending for a deliberate later start. Reserve a new job for new work. Never feed a controller-owned pending request to the manual operator CLI. The two paths share capacity and locks but use different lifecycle protocols.

### Trusted driver

- Approve the repository and base, user input and allowed tools out of band. Require owner confirmation of hosting, native subscription use and parallel-use permission, available included capacity, usage credits and paid fallbacks off. Fail closed on ambiguity. No API route. Supply positive integer total and codex limits only after qualification.
- `provision(job, snapshot)` must create one isolated worker, install the bounded regular-file wire snapshot and return its unique immutable generation. The job is the creation idempotency key. Maintain a durable lookup by job even if this call loses its reply. Protect private user state and authentication on the controller. Never mount that state in the worker. Exclude links from transport and preserve them at delivery. Reject unsupported inputs as in the supervised workflow.
- `identity(job)` independently observes that generation. Verify the same binding at every actual transport action, including deletion. Use a dedicated app-server home per job, a fresh connection on attachment and exclusive remote execution. Fence old connections and processes before takeover. A generation mismatch requires investigation. Do not reuse a worker name as proof of identity.
- `check(job, uid)` quiesces the writer and returns a frozen `Checked(uid, snapshot, tree, check_exit)`. Use independent checks in a credential-free environment against that exact content. Return a full immutable bytes snapshot and trusted Git tree ID, including original symlink entries and executable modes, excluding WARREN-RESULT.md. Do not trust tool output as evidence. A valid check exits with integer zero. Never execute returned files on the controller.
- `remove(job, uid)` ends the provider session and reaps subprocesses, verifies worker absence and returns `Removal(uid, worker_absent, processes_gone)` for the original generation. Both flags must be true. With missing UID after lost creation, identify the original by job and authoritative creation records or stop. Return NeverCreated(job) only if no generation was recorded and the driver has positively established that creation never happened, cannot still happen and left no processes. A missing name alone cannot prove removal. If absence cannot be established, keep the slot reserved. Driver operations must be bounded and monitor cancellation independently.
- `confirm(stage, job, proof)` obtains private owner decisions. Return exactly True for CLOSED only after provider session closure and included usage are confirmed. Return True for RELEASE only after reviewing the exact result and untrusted report for release. Default to refusal. Neither decision belongs in a model session.

### Client protocol

The target is the experimental Codex CLI 0.177.1 app-server protocol. The host handles initialization, environment/add with the verified worker generation as environment ID, restricted sandbox policy, deadlines and transport. Disable local execution, unqualified MCP and extra tools. Never forward arbitrary client configuration or API provider flags. Use a dedicated channel for this subset. The model uses ordinary shell and patch tools without SSH. Authenticate control channels independently.

1. Pass a decoded JSON RPC request to `client.request(frame)`. Forward only the returned normalized frame. Use fresh RPC IDs, one outstanding call, /work/A as the worker project path and a single text input of at most 32768 UTF-8 bytes. Supported methods are thread/start, thread/resume, thread/read and turn/start. Recover the saved Codex ID through `owner.binding()["thread"]`. A resumed thread can report an empty environment selection. Every turn explicitly selects the verified worker.
2. Require the bound cwd and idle thread status on start, resume and read. A new turn must report inProgress without an error. A rejected response interrupts the assignment. Match the successful result using `client.response(frame)` before relaying it. The host orders turn/start responses before turn notifications and filters output by the bound connection, thread and turn. Treat malformed or unexpected messages, RPC failures or uncertain delivery as a reason to stop and reconcile. Do not blindly forward other operations.
3. Forward the return of `client.approval(frame)` for item/fileChange/requestApproval to the owner. Only forward the result of `client.decision(frame)` back to Codex. Submit only the ticket id and a result containing the single decision field. Duplicate approval IDs and duplicate file items within a turn are rejected even after an answer. Completed turn IDs cannot be reused after handoff. Single-use accept or decline is supported. Drop stale decisions. Do not grant persistent access. Call `client.completed(frame)` on turn/completed. Only a successful completion returns the connection to idle.
4. Signal any unexpected client or upstream loss immediately with `client.transport_lost()` before consuming any more frames. Stop both transports and reconcile. This permanently interrupts the assignment. An attempted detach during an active request also interrupts it.
5. For an orderly handoff stop the old transport and detach at idle. Replay missed activity before sending another turn. Show the user the client change and current verified state. Use thread/read for private conversation history when authorized. The T3 transcript may omit direct-client turns. Address dynamic provider registration and UI synchronization separately.

## History and recovery

Run `python3 -IB scripts/uks/agents/codex_history.py ROOT PROJECT REPO JOB AFTER` as the private owner. Start at zero. Each page contains at most 100 events. Persist the last position after processing and use it as the exclusive next cursor, including across restarts. Only fixed events, client kind and position appear here. Protect the entire state directory. It also holds other sessions and their private data.

Use Ledger.status for authoritative state and Ledger.cancel to request cancellation. Stop forwarding on cancellation. Only reconnect idle assignments after verifying process ownership and worker identity. On partial admission, loss during a turn, uncertain removal or interrupted handback explicitly acquire the same owner lock and call owner.reconcile() after investigating. It finalizes failure or cancellation and never retries the assignment or publishes. If the original worker cannot be proven gone, leave the reservation in place. Confirm outstanding account checks privately with Ledger.confirm_account only after actual verification. A pending request that never reserved a slot can be cancelled directly. A SQLite trigger journals that transition atomically for controller assignments only.

Delivery uses the pinned base even when the source checkout advances. A changed tree creates a single-parent local result commit. An unchanged tree points to the original base. Cancellation wins through Ledger.release. A crash between Git publication and ledger completion may leave a local branch. Inspect it manually and do not adopt or republish it automatically. Only Ledger.result authorizes a completed result. The terminal journal entry commits in the same transaction as the ledger state. Use the journal for activity and the ledger for the result.

## Verification and rollout

Run `bun test scripts/uks/agents/` from the repository root. The deterministic suites use temporary repositories and synthetic driver and RPC inputs without accounts or network. For optional isolated compatibility testing, generate the installed protocol with `codex app-server generate-json-schema --experimental --out DIR`. In disposable offline namespaces with fresh homes, use a loopback scripted Responses fixture and separate exec-server, disable local execution, apply a patch, switch clients and check the worker change and untouched controller via an ordinary shell turn. Verify distinct worker markers independently.

Before wiring a live provider, qualify the driver, account controls, process teardown, cancellation, signed image, workload isolation, resource limits, browser and artifact policies, remote-only tools and T3 handoff in a separately approved rollout. Keep concurrency disabled until permission, billing and simultaneous worker isolation have been confirmed. Local protocol success establishes none of these live conditions.

### Offline compatibility observation, 29 December 2026

The integration exercise used real 0.177.1 app-server and exec-server binaries. The first connection was a scripted provider-side client labeled t3. A direct client used a fresh app-server with the same disposable home, resumed the original thread, read its previous turn and ran the check. No running T3 installation, live sign-in or provider inference was involved. The fixture supplied the outer sandbox policy after frame normalization. Codex reported unavailable nested user namespaces, so this trial establishes routing and continuity only.

The controller and two workers each started with calc.py returning 0 at the same absolute path. A scripted apply_patch requested 7. The second turn executed a Python assertion for 7 and read the worker marker. The supervisor separately inspected each directory after teardown. The local fixture recorded the following observations.

```text
apply_patch   Success. Updated the following files: M calc.py
exec_command  ONLY_A
              def value():
                  return 7
worker A      return 7
worker B      return 0
controller    return 0
```

The protocol comparison covered the thread/start selection, empty selection on thread/resume, thread/read with includeTurns, turn/start with a text input and an explicit environment, and turn/completed. File approvals used the generated FileChangeRequestApprovalParams fields and the accept and decline decision values in deterministic fixtures.


### Retained offline interoperability evidence

A second run used a disposable T3 CLI configuration with a test bridge and two independent Codex 0.177.1 app-server and exec-server pairs. The scripted model requested ordinary commands and patches. T3 stopped, a direct client resumed B and edited its file, then T3 restarted and tested both assignments. The harness used disposable Linux namespaces. Nested bubblewrap was unavailable. The harness supplied sandbox settings, simulated owner confirmations and derived test receipts from fixture output. This checks interoperability only. A production host must obtain independent check evidence and enforce the driver contract above.

The following capture retains selected B requests after normalization, corresponding response fields, tool events and final observations. Synthetic IDs are local to this run. The bridge added its sandbox policy after logging the outbound adapter frames. The empty environment list on resume is why the adapter explicitly selects the worker again for each turn.

```text
{"event": "to-server", "w": "B", "frame": {"id": 3, "method": "thread/start", "params": {"cwd": "/work/A", "environments": [{"environmentId": "3c4b9b8b9cb44f8ca754f922ad905429", "cwd": "/work/A"}]}}, "uid": "3c4b9b8b9cb44f8ca754f922ad905429"}
{"event": "from-server", "w": "B", "m": "thread/start", "fields": {"id": "01a2bf3e-4837-7560-80d5-11a1f583ca0f", "cwd": "/work/A", "environments": [{"environmentId": "3c4b9b8b9cb44f8ca754f922ad905429", "cwd": "/work/A", "runtimeWorkspaceRoots": ["/work/A"]}], "status": {"type": "idle"}}, "uid": "3c4b9b8b9cb44f8ca754f922ad905429"}
{"event": "issued", "elapsed": 9.953, "key": "lab-patch-B", "tool": "apply_patch"}
{"event": "result", "elapsed": 9.97, "key": "lab-patch-B", "output": "Success. Updated the following files:\nM calc.py\n"}
{"event": "to-server", "w": "B", "frame": {"id": 3, "method": "thread/resume", "params": {"cwd": "/work/A", "threadId": "01a2bf3e-4837-7560-80d5-11a1f583ca0f"}}, "uid": "3c4b9b8b9cb44f8ca754f922ad905429"}
{"event": "from-server", "w": "B", "m": "thread/resume", "fields": {"id": "01a2bf3e-4837-7560-80d5-11a1f583ca0f", "cwd": "/work/A", "environments": [], "status": {"type": "idle"}}, "uid": "3c4b9b8b9cb44f8ca754f922ad905429"}
{"event": "to-server", "w": "B", "frame": {"id": 4, "method": "thread/read", "params": {"threadId": "01a2bf3e-4837-7560-80d5-11a1f583ca0f", "includeTurns": true}}, "uid": "3c4b9b8b9cb44f8ca754f922ad905429"}
{"event": "from-server", "w": "B", "m": "thread/read", "fields": {"id": "01a2bf3e-4837-7560-80d5-11a1f583ca0f", "cwd": "/work/A", "environments": [], "status": {"type": "idle"}}, "uid": "3c4b9b8b9cb44f8ca754f922ad905429"}
{"event": "to-server", "w": "B", "frame": {"id": 5, "method": "turn/start", "params": {"threadId": "01a2bf3e-4837-7560-80d5-11a1f583ca0f", "cwd": "/work/A", "input": [{"type": "text", "text": "lab-direct-B"}], "environments": [{"environmentId": "3c4b9b8b9cb44f8ca754f922ad905429", "cwd": "/work/A"}]}}, "uid": "3c4b9b8b9cb44f8ca754f922ad905429"}
{"event": "from-server", "w": "B", "m": "turn/start", "fields": {"id": "01a2bf3e-6992-7003-8eb5-d0ec091ad2cd", "status": "inProgress"}, "uid": "3c4b9b8b9cb44f8ca754f922ad905429"}
{"event": "issued", "elapsed": 11.413, "key": "lab-direct-B", "tool": "exec_command"}
{"event": "result", "elapsed": 11.485, "key": "lab-direct-B", "output": "def value():\n    return 3\n"}
{"event": "issued", "elapsed": 13.929, "key": "lab-resumed-B", "tool": "exec_command"}
{"event": "result", "elapsed": 13.993, "key": "lab-resumed-B", "output": "ONLY_B\nf4bbdcd22eed247f52a01e4fe1fc42b733161b9b\ndiff --git a/calc.py b/calc.py\nindex 351b79b..d963f2b 100644\n--- a/calc.py\n+++ b/calc.py\n@@ -1,2 +1,2 @@\n def value():\n-    return 0\n+    return 3\n"}
COMPLETE A 1272dc4344873a6faae47992da6cb5b886e9f941
COMPLETE B f4bbdcd22eed247f52a01e4fe1fc42b733161b9b
T3 CLIENT SWITCH VERIFIED
OBSERVED A {'A/calc.py': 'def value():\n    return 1', 'marker': 'ONLY_A'}
OBSERVED B {'A/calc.py': 'def value():\n    return 3', 'marker': 'ONLY_B'}
OBSERVED HOST {'A/calc.py': 'def value():\n    return 0', 'marker': 'ONLY_HOST'}

```

The following schema projections and SHA-256 file digests came from the experimental CLI generation command above. The deterministic approval tests supply each required field and exercise the two individual supported responses. The lab did not exercise interactive file approval.

```text
{"schema": "v2/ThreadStartParams", "sha256": "e32a9ebe79425619b1cc541768cf0ac199294f4106a86e9cc08e74e1e5139b30", "required": [], "environmentRequired": ["cwd", "environmentId"]}
{"schema": "v2/ThreadResumeParams", "sha256": "53b43f45c655d7f040308c419b090892db737cbbb4997b6369a4c41406edf594", "required": ["threadId"]}
{"schema": "v2/ThreadReadParams", "sha256": "dfe040c6ac71d30795b8be3f3ff232e66f362a37f883b491e5d1ea367f470db4", "required": ["threadId"]}
{"schema": "v2/TurnStartParams", "sha256": "6624fbfa2a279ff5979bc82c4ed01c6f266e2600467437772d55a6845df6e7b6", "required": ["input", "threadId"], "environmentRequired": ["cwd", "environmentId"]}
{"schema": "FileChangeRequestApprovalParams", "sha256": "13848b26814c286ad6425a20d01c1691c86790e1f9e2529399677a8a22fe0d18", "required": ["itemId", "startedAtMs", "threadId", "turnId"]}
{"schema": "FileChangeRequestApprovalResponse", "sha256": "b95b03ee6be674e25cee2e863cc135a28620e1070addd2f34685aadee27cde08", "required": ["decision"], "decisions": ["accept", "acceptForSession", "decline", "cancel"]}
```

For the opt-in scripted host, local rehearsal and prerequisites for a disposable UKS Pod, see [Codex executor qualification](uks-codex-qualification.md).
