# Coordinator identity

**Kind:** contract
**Design state:** approved
**Delivery:** unscheduled
**Arrived:** 2026-12-07
**Current truth:** `src/core/wire-coordinator.ts` (vocabulary), `src/coordinators/` (rules, change cursor), `src/db/repos/coordinators.ts` and `src/db/schema/coordinators-*.ts` (storage), `src/server/handlers/coordinators.ts` (HTTP), `src/client/coordinators.ts` (SDK), `src/cli/commands/coordinator.ts` and `src/cli/commands/runs.ts` (CLI)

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

Waiting: Claude Code runs `warren wait` in the background. Codex calls
`warren runs --parent <id> --changed-since <cursor>` once per turn and
keeps the returned cursor.

## 4. Steer sender identity

The later `warren steer` work records who sent each steer. It stores the
sender's coordinator ID and validates it with `requireCoordinator`
(`src/coordinators/service.ts`), the same existence check dispatch
uses. The coordinator record's `createdBy` and `label` then say who
sent the steer. This record adds no steer behavior, and
`POST /runs/:id/steer` is unchanged.

## 5. Not in this contract

- No console UI. No plan-run support: `POST /plan-runs` children are not
  tagged.
- No coordinator lifecycle (close or archive) and no free-form metadata.
  The ID is Warren's own and never a host thread ID.
