# Coordinator identity

**Kind:** contract
**Design state:** approved
**Delivery:** unscheduled
**Arrived:** 2026-12-07
**Current truth:** `src/core/wire-coordinator.ts` (vocabulary), `src/coordinators/` (rules, change cursor, attention), `src/runs/heartbeat.ts` (the heartbeat shared with the watchdog), `src/db/repos/coordinators.ts` and `src/db/schema/coordinators-*.ts` (storage), `src/server/handlers/coordinators.ts` (HTTP), `src/client/coordinators.ts` (SDK), `src/cli/commands/coordinator.ts` and `src/cli/commands/runs.ts` (CLI)

A coordinating agent session dispatches Warren workers and treats them
like sub-agents. It can be Claude Code or Codex in a plain terminal, CI,
or a T3 Code manager thread. This record gives that session a durable
identity that Warren owns, so the session can find its workers again
after a restart or after its conversation is compacted. It is part of
the CLI-parity program (TrentBrown/warren#21, issue #23).

## 1. Contract

| Route | Policy | Result |
|---|---|---|
| `POST /coordinators` `{label?}` | `dispatch` | 201 `{coordinator}` |
| `GET /coordinators?limit=` | `readOperator` | 200 `{coordinators}`, newest first, default 50, at most 500 |
| `GET /coordinators/:id` | `readOperator` | 200 `{coordinator}`; 404 unknown |
| `GET /coordinators/:id/runs?changedSince=` | `readOperator` | 200 `{coordinatorId, runs, total, cursor}`; 404 unknown; 400 malformed cursor |

- A coordinator is `{id, label, createdAt, createdBy}`. The ID is
  `crd_` plus 12 base32 characters. `label` is optional, non-blank and at
  most 200 characters; an explicit `null` is 400 (omit the field instead). `createdBy` is the admitted actor kind
  (`operator` today).
- `POST /runs` accepts `coordinatorId` and stores it on the run
  (`runs.coordinator_id`). A malformed ID, including an explicit `null`, is
  400. An unknown ID is 404.
  A coordinator that already holds 500 workers is 409
  `coordinator_worker_limit`. Each refusal happens before anything is
  spawned, so no run row exists afterwards.
- Operators see `coordinatorId` on run rows. The public projection
  omits it.
- The infra-lost retry and the provider retry copy the worker's
  `coordinatorId` onto the replacement run. A continue, replicate or
  rescue dispatch carries only the `coordinatorId` its request states.
- `GET /instance` advertises `capabilities.coordinators: true` to an
  operator.

## 2. The worker list and its cursor

The worker list holds every run tagged with the coordinator, oldest
first. Each entry is a summary: `id`, `agentName`, `projectId`, `state`,
`failureReason`, `prUrl`, `prState`, `branch`, `costUsd`, `createdAt`,
`startedAt` and `endedAt`. `warren show <id>` reads one run in full.

The cursor holds no server state. For each worker, the server computes a
fingerprint: the first 8 bytes of SHA-256 over the coordinator ID, the
run ID and the fields a coordinator acts on (`state`, `failureReason`,
`prUrl`, `prState` and `endedAt`). The cursor is `c1.` followed by the
base64url encoding of the sorted fingerprints. With `changedSince`, the
response lists the workers whose current fingerprint is not in the
cursor, which means the new workers and the changed ones. Every
response carries a fresh cursor over all workers.

- A worker whose fingerprinted fields did not change is not listed again.
  Cost and token counters are left out of the fingerprint, so a running
  worker does not read as changed on every poll.
- A cursor from another coordinator matches nothing, so every worker
  reads as changed. It can repeat a worker, but it never misses one.
- A server restart does not invalidate a cursor.
- The 500-worker limit keeps a cursor near 5.5 KB in a query string.
  Concurrent dispatches can pass the limit by the number in flight. The
  list and the cursor stay correct when that happens.

Alternatives that were rejected: a per-run revision column (about forty
write paths would have to bump it), the events high-water mark (every
running worker reads as changed), and server-side snapshots (a write on
every read, plus a retention policy).

## 3. CLI

- `warren coordinator start [--label]`, `warren coordinator show <id>` and
  `warren coordinator list [--limit]`.
- `warren run ... --parent <coordinator-id>` tags the dispatch.
- `warren runs --parent <id> [--changed-since <cursor>]` prints the
  worker list. It never truncates, so it does not take `--limit`.
  `warren runs [--project | --agent] [--limit]` lists runs through
  `GET /runs`.

Under `--json` each command prints one `warren.cli/v1` record (warren#22):
`result` with the body above as `data`, or `error` with `{code, message}`.
The entries live in `src/cli/json-contract-table.ts`.

Waiting: Claude Code runs `warren wait --parent` in the background (section
5). Codex calls `warren runs --parent <id> --changed-since <cursor>` once per
turn and keeps the returned cursor.

## 4. Steer sender identity

A steer names its coordinator sender with `coordinatorId`. Warren checks
it with `requireCoordinator` (`src/coordinators/service.ts`), the same
existence check dispatch uses. The run must be that coordinator's worker.
The steer record copies the coordinator's `label` and marks the sender
`asserted`. Each worker in the list carries its `steers`, and the
fingerprint includes their count. See
[steering authority](./steering-authority.md) (warren#28).

## 5. Attention and waiting (warren#27)

Each worker in the list carries `attention`, the reasons it needs a human,
in this order (empty when none). The body adds `needsAttention`, the number
of listed workers with any reason. Nothing is stored: the server derives
attention each time it reads the list.

| Reason | Rule |
|---|---|
| `question` | An open question in the questions inbox names the worker (`runId`). A GateReeve park arrives as one. |
| `failed` | The worker failed, for any reason, including the watchdog's `timed_out`. |
| `pr_ready` | The worker succeeded and its PR is open, waiting on a merge. |
| `stalled` | The worker is `queued` or `running` and has recorded no run event for its project's stall threshold. |

**Stalled.** Progress is any persisted run event, of any kind or origin:
transcript lines, Warren lifecycle events, steers, and GateReeve report
events. The heartbeat is the heartbeat watchdog's own (`src/runs/heartbeat.ts`,
warren-285d): the newest event's time, else `startedAt`, else (for a queued
run) `createdAt`. The threshold is `.warren/config.yaml`
`attention.stallAfterMinutes`, an integer from 1 to 1440; the default is 20
minutes, above the 10-minute in-turn silence cancel and below the watchdog's
45-minute force-fail, so a coordinator hears of the silence before the run
fails. A worker with no project, or whose config cannot be read, uses the
default. Like the plan-run merge-stall warning, stalled is a warning: it never
changes run state, and an unreadable heartbeat is never stalled. The
watchdog stays the only path that fails a silent run.

**What wakes a coordinator.** The cursor fingerprint (section 2) also covers
the attention reasons, the worker's open question IDs, and, for an unfinished
worker, its count of Warren lifecycle *notice* events. A notice is a run
event whose kind is namespaced `<area>.<action>` (it contains a `.`, as
`steer.sent`, `cancel.requested`, `budget.exceeded`, `reap.*` and
`watchdog.*` do) and whose origin is not `agent`. So a new steer, a cancel
request or a crossing of the stall threshold lists the worker as changed,
while a transcript line (`text`, `tool_use`, `state_change`) is progress but
not a change. New Warren lifecycle events must keep the namespaced naming to
wake coordinators. The count, not the newest ID, is fingerprinted, because a
Postgres `serial` ID can become visible after a higher one was read.

**`warren wait --parent <id> [--changed-since <cursor>] [--timeout <duration>]`**
polls the list every 5 s through the SDK's `waitForCoordinatorChange`. It
returns the changed workers with `timedOut: false` as soon as a read lists
any, or after the timeout (default 30 minutes, at most 24 hours) with
`runs: []` and `timedOut: true`. Both exit 0 and carry the cursor to resume
from. Without `--changed-since` the first read is the baseline. Transient
errors (unreachable server, 5xx) are retried within the window; if the last
read of the window still fails, the command ends with that error (exit 3
unreachable, exit 1 otherwise) rather than reporting a quiet window, and the
coordinator resumes with the cursor it already holds. `GET /instance` advertises
`capabilities.coordinatorAttention: true`.

The coordinator loop: read `warren runs --parent <id>` once, then repeat
`warren wait --parent <id> --changed-since <cursor> --timeout 30m`, act on
each changed worker's `attention`, report to the human, and keep the new
cursor. Each return is a real change or the backstop firing.

## 6. Not in this contract

- No console UI. No plan-run support: `POST /plan-runs` children are not
  tagged.
- No coordinator lifecycle (close or archive) and no free-form metadata.
  The ID is Warren's own and never a host thread ID.
