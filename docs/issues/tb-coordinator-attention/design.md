# Design - tb-coordinator-attention

**Status:** draft

Source: `interview.md` D1-D11 (all agent-answered under goal autonomy),
TrentBrown/warren#27 including its "Stall backstop" section, and the
"Waiting" design of TrentBrown/warren#21.

## Problem

A coordinator (#23) can list its workers and learn which ones changed, but
it cannot tell which of them need a human without reading each run. It also
cannot block until something happens: a Claude Code coordinator has no
`wait` for "any of my workers", and a worker that goes silent is invisible
until the 45-minute watchdog fails it. Each coordinator would have to run its
own timers to notice silent workers, which #27 rules out: Warren owns that.

## Intent

1. `warren runs --parent <id>` and its `--json` record mark each worker that
   needs attention, with the reasons: an open question or park, a failure, a
   ready PR, or stalled.
2. Stalled means unfinished (`queued` or `running`) with no persisted run
   event for N minutes. N is a per-project setting with a default of 20. Any
   run event counts as progress.
3. `warren wait --parent <id> --timeout <duration>` returns when any worker
   changes (state, PR, attention, or a new Warren lifecycle event such as a
   steer) or when the timeout passes, and gives the resume cursor either way.
4. HTTP, OpenAPI and CLI references document it. No migration is needed.

## Chosen shape

### Attention reasons (D1)

`src/core/wire-coordinator.ts` gains `ATTENTION_REASONS = ["question",
"failed", "pr_ready", "stalled"]`. Each `CoordinatorWorker` gains
`attention: AttentionReason[]` in that order, empty when none.

| Reason | Rule |
|---|---|
| `question` | An open question (`questions.state = 'open'`) has `runId` = the worker. GateReeve parks arrive this way. |
| `failed` | `state = 'failed'`, any failure reason (including `timed_out`). |
| `pr_ready` | `state = 'succeeded'` and `prState = 'open'`. |
| `stalled` | `state` is `queued` or `running` and heartbeat age ≥ the project's stall threshold (below). |

`CoordinatorRunsView` gains `needsAttention`: how many listed workers have at
least one reason.

### Stalled, on the watchdog's heartbeat (D2, D3, D4)

- `computeIdleMs` moves from `src/runs/watchdog.ts` into
  `src/runs/heartbeat.ts` (`heartbeatIdleMs`). The watchdog imports it, so
  the watchdog and the stall mark share one heartbeat: the newest event of
  any kind or origin, else `startedAt`. For the stall mark the fallback
  continues to `createdAt`, so a queued run with no events anchors on its
  creation; the watchdog's own path (running runs, which have `startedAt`)
  is unchanged.
- Both unfinished states can stall (`queued`, `running`): the mandate says
  "not finished". The watchdog still force-fails only `running` runs.
- `isStalled(run, idleMs, thresholdMs)` sits beside it. An unknown heartbeat
  (null) is not stalled, following the merge-stall warning's rule that what
  cannot be read never raises an alarm. Stalled never changes run state; the
  watchdog stays the only path that fails a silent run.
- The threshold is `.warren/config.yaml` `attention.stallAfterMinutes`
  (integer 1-1440), schema in a new `src/warren-config/attention-config.ts`.
  The default is 20 minutes (`DEFAULT_STALL_AFTER_MINUTES`). The server reads
  each worker's project config through `deps.warrenConfigs` (one read per
  project per request, cached). A worker with no project, an unknown project,
  or a config that fails to load uses the default.

### Change detection generic over run events (D5)

A *child change* is anything that alters what a coordinator acts on: the
worker's summary fields, its attention reasons, or a Warren lifecycle event
(a steer, a cancel request, a budget trip). Issue #27 defines the wake as
"returns when any child ... changes state or gains an open question" and
says each return is "either a real event or the backstop firing"; the
mandate keeps *progress* (any event, which resets the stall clock) separate
from *change*. A transcript line is progress, not a change: waking on it
would return every few seconds while any worker runs.

The worker fingerprint (`src/coordinators/cursor.ts`) hashes, besides the
existing fields, the sorted attention reasons, the sorted IDs of the
worker's open questions (so a second question on a worker that already has
one is a change, and so is answering one of two) and `noticeCount`: the
number of the worker's *notice* events. A notice is a run event whose kind contains
`.` (Warren's `<area>.<action>` lifecycle naming) and whose `origin` is not
`agent`. Transcript kinds (`text`, `tool_use`, `state_change`, ...) are
progress but not notices.

- A new steer (`steer.sent` today, and any namespaced kind #28 adds), a
  cancel request, a budget trip, a reap step and a watchdog event all wake the
  coordinator. No code names steer.
- Notices are read for non-terminal workers only: one indexed query per such
  worker (`count(*)` over its events with the predicate). Terminal workers
  read `noticeCount = null`; their own fields changed when they ended, and
  steering a terminal run is refused.
- A count, not the newest ID: events are append-only, so every newly visible
  notice raises the count. A Postgres `serial` ID can become visible after a
  higher one was already read, which would hide a notice behind an unchanged
  maximum.
- The cursor format stays `c1.`. A cursor from before this change matches
  nothing, so every worker reads as changed once (a repeat, never a miss).

### Repositories and service

- `EventsRepo.countNotices(runId)` and `QuestionsRepo.openIdsByRun(runIds)`
  (open question IDs grouped by run)
  (both dialects through drizzle).
- `src/coordinators/attention.ts` builds the per-worker attention input
  (heartbeat, notice ID, open-question set, thresholds) and the reasons.
  `listCoordinatorWorkers` takes the extra repos and a stall-threshold
  resolver through its deps; the handler wires them from `ServerDeps`.

### `wait --parent` (D6, D7)

- SDK: `waitForCoordinatorChange(client, id, {changedSince?, timeoutMs,
  intervalMs?, signal?})` in `src/client/coordinator-wait.ts`. Without
  `changedSince`, the first read is the baseline. It then polls
  `GET /coordinators/:id/runs?changedSince=` every 5 s (transient errors
  retried, as `waitForRun` does) and returns `{...body, timedOut}`; on timeout
  it returns the last cursor and `runs: []`.
- CLI: `warren wait [run-id] [--parent <id>] [--changed-since <cursor>]
  [--timeout <duration>] [--summary]`. Exactly one of `<run-id>` and
  `--parent`. `--changed-since` needs `--parent`; `--summary` refuses it.
  `--timeout` accepts a duration (`90s`, `10m`, `1h30m`) or bare seconds for
  both forms; with `--parent` the default is 30 minutes and the ceiling is 24
  hours. A change and a timeout both exit 0. The `--parent` path lives in
  `src/cli/commands/wait-parent.ts`.
- `--json`: one `result` record whose `data` is `{coordinatorId, runs, total,
  needsAttention, cursor, timedOut}`; failures are `error` records per #22.
  `json-contract-table.ts` describes both forms of `wait` and the new
  `runs` fields.
- Pretty output lists the changed workers with an `attention` column, or
  `no change within <duration>`, then the cursor.

### Discovery and documentation (D9)

- `GET /instance` adds `capabilities.coordinatorAttention: true` for
  operators.
- docs/design/coordinators.md gains an "Attention and waiting" section.
- `docs/http-api.md`, `docs/openapi.yaml` (worker schema: `attention`,
  `needsAttention`) and `docs/cli-reference.md` are regenerated.
- docs/project-setup.md or docs/design/warren-config.md lists the new
  config key.

## Alternatives considered

- **A `watchdog.stalled` event from the watchdog tick.** It would reset the
  heartbeat the watchdog measures, needs per-project config inside the
  watchdog, and lags a tick. Rejected (D2).
- **Waking on every new event.** Every running worker would wake the
  coordinator on each tool call; the coordinators design rejected this.
- **Naming steer kinds explicitly.** Couples this branch to #28's event names.
  The namespaced-notice rule covers them generically.
- **A server long-poll route.** More HTTP surface, proxy timeouts, and
  connection lifetime handling, for no gain at 5 s polling. Can come later.
- **A stored `attention` column.** Needs writes on every transition and a
  migration; the read-time rule needs neither.

## Constraints

- Mandate constraints (grant): build on the watchdog and merge-stall
  pattern; any event is progress; #23's coordinator ID; #22's `--json`
  contract; references regenerated; no Dagu or systemd; self-contained next
  to #28; stop at a ready, unmerged PR.
- Delivery constraints (grant, carried forward verbatim in intent):
  - the branch `tb-coordinator-attention` starts from `origin/main`
    (fb379179);
  - the PR opens before boundary review round 1, and the review and check
    arguments stay the same across rounds;
  - at ready-pr, done, merged, parked, question, failed or blocked, the agent
    messages the manager thread (`t3_thread_send`, title, `STATE`, summary,
    `NEEDS`, PR URL and head SHA);
  - when the PR is ready, a comment on TrentBrown/warren#27 gives its link,
    with no tailnet hostnames or secrets;
  - no merge, release, deploy or Playpen change.
- AGENTS.md: 500-line file budget (`src/warren-config/schema.ts` has one line
  of headroom; `src/client/client.ts` and `src/cli/main.ts` are near the
  ceiling), cognitive complexity 15, no `any`, wire vocabulary in
  `src/core/`, layer rules (`src/core/` imports nothing, handlers do not
  touch the schema), Postgres coverage for new repo methods.

## Open risks

- **Queued runs in a long admission queue** read as stalled after the
  threshold. That is intended (the mandate says "not finished"); a project
  with long queues raises `stallAfterMinutes`.
- **Long silent stretches.** A model turn that streams deltas for over 20
  minutes with no persisted event, or a single tool call that runs that long,
  reads as stalled. That is a warning only; projects with long silent steps
  raise `stallAfterMinutes`.
- **Polling cost.** Each `wait --parent` poll runs one heartbeat query and one
  notice query per running worker. At 5 s polling and tens of running
  workers this is small; the notice query scans one run's events through
  the `(run_id, seq)` index.
- **Dotted-kind convention.** A future Warren lifecycle event with a bare
  kind would not wake `wait --parent`. The rule is documented in
  docs/design/coordinators.md so new events follow it.
- **#28 merges first.** Expected; this branch rebases after it. Conflicts are
  limited to the contract table, `wait` registration and instance facts.

## Changes
