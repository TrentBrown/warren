# Prompt an idle coordinator in a test host

The [adapter](../scripts/coordinator-wakeup/adapter.ts) supports one host today,
the [in-process Bun test host](../scripts/coordinator-wakeup/adapter.test.ts).
It simulates a session prompt with an empty callback. It installs nothing
and sends no real wakeups to Codex, Claude Code, T3 Code or a Warren worker.

Run the demonstration from the repository root with dependencies installed.

```sh
bun test scripts/coordinator-wakeup/adapter.test.ts
```

The host uses a fake transport. One test leaves a parent wait outstanding,
then supplies a stalled worker while the session is idle. Other tests cover
questions, failures, ready PRs, restarts and quiet waits.

## Bind a session

1. Bind one trusted session to one Warren client and coordinator ID. Use
   one canonical base URL per server. The adapter rejects a second subscription
   for the same URL and coordinator in this process until the first is
   aborted and its poll settles. Use a single host process for each pair.
   The host must keep its
   private checkpoint store separate for each server and account. The test
   uses a Map keyed by coordinator ID and copies it to simulate a restart.
   A persistent host would load that map before subscribing and durably
   replace each cursor on a successful store write.
2. Call `subscribe` with the callbacks shown in the test host, an
   `AbortController` signal, a wait budget in milliseconds, and
   `enabled: true` only for a session that opted in. Without that flag
   there is no poll function. The host schedules the returned function
   while the session is idle, starting the next wait when the last settles.
   Use a positive budget such as 30 minutes (1800000 ms). The tests use
   zero for an immediate read. Overlapping calls share one wait.
3. Bind `prompt` to that idle session in advance. Pass no arguments.
   Keep credentials, cursors, question bodies, reports and worker output
   out of the signal. A prompt authorizes no answer, retry, steer or
   change of scope.
4. After the prompt the adapter reads **every** worker. In
   `readGovernedStatuses`, refresh each active workflow tracked for that
   coordinator with `gatereeve warren status "$WF" --json`, respecting the
   configured ledger. Return an empty list if none are governed. Keep the
   existing separate wait for changes that occur only in governed workflows.
   The private `report` callback receives the fresh workers and statuses.
   Report unresolved questions even if another worker triggered the prompt.

## Resume or disable

On first use, the adapter reads the full list so a pending question can
prompt immediately. It resumes with the SDK equivalent of `wait --parent`
using the last acknowledged cursor. Unchanged timeouts, transcript output
and changes without attention stay quiet. A batch of changed workers with
attention prompts once. A second question or lifecycle change on a worker
that still needs attention can prompt again even if the reason is unchanged.

Quiet changes advance the cursor. A prompt advances it only after the
report succeeds, using the full read's cursor. On error, stop polling,
surface the failure privately and reconnect with the saved cursor. If the
server rejects a cursor, explicitly start fresh for that binding. Losing
a checkpoint or crashing after reporting but before saving can repeat a
prompt. Snapshot cursors cannot recover transient changes that reverted
while disconnected.

To disable, stop scheduling, call `abort()` on the controller and let the
outstanding call settle. An in-flight request may finish. Leave `enabled`
unset on restart. The ordinary [coordinator skill](coordinator-skill.md#how-each-harness-waits)
still works independently. For a manual check, run
`warren runs --parent "$CRD" --json` and refresh governed statuses as above.
Pass the returned `data.cursor` to
`warren wait --parent "$CRD" --changed-since "$CURSOR" --timeout 30m --json`
or check changes with `warren runs --parent "$CRD" --changed-since "$CURSOR" --json`
on the next turn. Refresh the full list before reporting.
