# Interview - tb-coordinator-attention

**Feature start:** 2026-12-07
**Status:** concluded 2026-12-07
**Run:** GateReeve `warren-coordinator-attention-1` (full rigor, goal autonomy)
**Issue:** TrentBrown/warren#27, part of TrentBrown/warren#21

## Human grant cited by this run

**Answered by:** human

> merge #25 and #263, start steer and #27

Context: Trent's T3 manager thread relayed this instruction. "#27" is
TrentBrown/warren#27. The manager's brief sets the scope and the constraints:

- `warren runs --parent <id>` (and `--json`) marks runs that need attention:
  an open question or park, a failure, a ready PR, or stalled. Stalled means
  a run that isn't finished and has recorded no progress for N minutes, with
  N set per project and a sensible default.
- Build on the heartbeat watchdog (`timed_out`, warren-285d) and the
  plan-run merge-stall warning. Don't add a parallel mechanism.
- Any run event counts as progress, including the GateReeve report and
  progress events planned in TrentBrown/gatereeve#264.
- `warren wait --parent <id> --timeout <duration>` returns on any change to a
  child run or on timeout, and gives a resume cursor either way.
- Use #23's coordinator ID and `runs --parent` (fb379179). `--json` follows
  #22's contract.
- Update the OpenAPI, HTTP and CLI references; SQLite and Postgres migrations
  only if needed. No Dagu or systemd: Warren's own server owns this.
- `warren steer` (#28) is built in parallel. A new steer is a child change
  that `wait --parent` should wake on, so change detection must be generic
  over run events.
- Stop at a ready, unmerged PR.

Issue #27's "Stall backstop" section (agreed with Trent on 2026-12-07) adds:
Warren owns detecting silent workers, so coordinators don't run their own
timers; a run that is busy but hasn't committed anything isn't stalled; the
coordinator skill (#21) documents the loop.

Goal autonomy forbids asking the human. Every question below was answered by
the agent from the brief, the code and the repository rules.

## Facts gathered before the questions

- The worker list (`GET /coordinators/:id/runs`, `src/coordinators/service.ts`)
  returns compact summaries plus a stateless `c1.` cursor: 8-byte SHA-256
  fingerprints over `state`, `failureReason`, `prUrl`, `prState`, `endedAt`
  (`src/coordinators/cursor.ts`). docs/design/coordinators.md rejected an
  events high-water mark because every running worker would read as changed.
- The heartbeat watchdog (`src/runs/watchdog.ts`) ticks every 30 s over
  `running` runs. Its heartbeat is the newest event's `ts`, falling back to
  `startedAt` (`computeIdleMs`). Past the budget (45 min,
  `WARREN_RUN_HEARTBEAT_TIMEOUT_MS`) it force-fails the run `timed_out`.
- The merge-stall warning (`src/plan-runs/merge-stall.ts`) is a warning that
  never changes run state and stays silent when it cannot tell
  ("false-alarm discipline").
- The in-turn monitor cancels a run after 10 min of silence inside an open
  turn (`WARREN_TURN_STALL_MS`).
- Persisted event kinds fall into two families. Harness transcript kinds are
  bare words: `text`, `thinking`, `tool_use`, `tool_result`, `state_change`,
  `telemetry`, plus a few warren samples such as `run_pod_memory_sample`.
  Warren lifecycle events are namespaced `<area>.<action>`: `steer.sent`,
  `steer.delivered`, `cancel.requested`, `budget.exceeded`, `turn.stalled`,
  `reap.*`, `spawn.*`, `watchdog.*`, `plan_run.*`, `mulch.record.added`.
  Events carry `origin` (`warren` or `agent`); `agent` marks a raw line the
  agent could have printed.
- Open questions (`questions` table, docs/design/questions-inbox.md) carry an
  opaque `run_id`. A GateReeve park reaches the human as such a question.
- Per-project knobs live in `.warren/config.yaml` (`DefaultsConfigSchema`),
  read through `WarrenConfigCache` (`deps.warrenConfigs`).
  `src/warren-config/schema.ts` has 1 line of headroom.
- `warren wait <run-id> --timeout <seconds>` polls with the SDK's
  `waitForRun`. `parseDurationMs` (`src/preview/duration.ts`) parses `30m`,
  `1h30m`.

## D1. What counts as "needs attention", per worker?

**Answered by:** agent

**Options considered:** (a) a single boolean; (b) a list of reasons from a
closed vocabulary; (c) a free-text note.

**Answer:** (b). Each worker gets `attention: AttentionReason[]`, empty when
nothing is needed, in a fixed order:

- `question`: an open question in the questions inbox whose `runId` is the
  worker. A GateReeve park arrives as such a question, so it covers parks.
- `failed`: the worker's state is `failed` (any failure reason, including
  the watchdog's `timed_out`).
- `pr_ready`: the worker `succeeded` and its PR is `open`, so it waits on a
  human merge.
- `stalled`: see D2.

`cancelled` is not a reason: someone chose it. The body also carries
`needsAttention`, the number of listed workers with at least one reason.

**Reversibility:** the vocabulary is additive (`warren.cli/v1` may add
fields and values).

## D2. What is "stalled", and how does it build on the watchdog?

**Answered by:** agent

**Options considered:** (a) the watchdog tick emits a one-shot
`watchdog.stalled` event; (b) the server derives `stalled` when it reads the
worker list, from the watchdog's own heartbeat; (c) a new stall loop.

**Answer:** (b). A worker is stalled when it is unfinished and its
heartbeat is at least the project's stall threshold old. The heartbeat is the
watchdog's: the newest event of any kind, else `startedAt`. The heartbeat
function moves out of `watchdog.ts` into a shared module both use, so there
is one definition. Like the merge-stall warning, stalled is a warning: it
never changes run state, and an unreadable heartbeat reads as not stalled.
The watchdog remains the only thing that fails a silent run.

(a) was rejected: the stall event would itself be the newest event and reset
the heartbeat the watchdog measures, the watchdog would need per-project
config, and the mark would lag up to a tick. (c) is the parallel mechanism the
brief forbids.

Every unfinished state can stall: `queued` and `running`. The mandate
defines stalled as "not finished", and a run stuck in admission or spawn for
the threshold is worth a coordinator's look. A queued run with no events
anchors on its `createdAt`; a running run with no events on `startedAt`
(falling back to `createdAt`). The watchdog keeps force-failing only
`running` runs, as today.

(Revised after design review round 1, finding F1: the first answer excluded
`queued`.)

**Reversibility:** a read-time rule; changing it touches no stored data.

## D3. What is progress?

**Answered by:** agent

**Answer:** any persisted run event, of any kind or origin: transcript,
lifecycle, steer, and GateReeve report and progress events (gatereeve#264),
which reach Warren as run events. A busy worker that has committed nothing
but keeps producing events is not stalled. This is the watchdog's heartbeat
definition unchanged.

**Reversibility:** follows the watchdog definition.

## D4. Where is N set, and what is the default?

**Answered by:** agent

**Options considered:** an env var; a per-project config key; both.

**Answer:** a per-project key in `.warren/config.yaml`:
`attention.stallAfterMinutes`, an integer from 1 to 1440. The default is
**20 minutes**: above the 10-minute in-turn silence cancel and long enough for
one slow silent gate command, and well below the watchdog's 45-minute
force-fail, so the coordinator hears of the silence before the run dies. A
worker with no project, or whose project config cannot be read, uses the
default (the attention read never fails because of a bad config file).

**Reversibility:** a config key; the default is a constant.

## D5. What does `wait --parent` wake on? (generic over run events)

**Answered by:** agent

**Options considered:** (a) the existing fingerprint only; (b) the newest
event of any kind; (c) the fingerprint plus the attention reasons plus the
newest Warren lifecycle event.

**What "a change to a child run" means.** The mandate separates *progress*
("any run event counts as progress") from *change* ("returns on any change
to a child run"). Issue #27, which the mandate restates, defines the wake as
"returns when any child of that coordinator changes state or gains an open
question", and says "Coordinators loop on it, so each return is either a real
event or the backstop firing." The manager adds that a new steer is a child
change. So a change is anything that alters what the coordinator acts on: the
worker's summary fields, its attention reasons, or a Warren lifecycle event
such as a steer. A transcript line (a tool call, a text block) is progress:
it resets the stall clock but is not a change, or every running worker would
wake the coordinator every few seconds and no return would be "a real event".

**Answer:** (c). The worker fingerprint adds the sorted attention reasons,
the sorted IDs of the worker's open questions (a second open question, or
answering one of two, is a change even though the `question` reason stays;
revised after design review round 2), and the number of the worker's
*notice* events. A notice is a run event whose
kind is namespaced `<area>.<action>` (contains a `.`) and whose origin is not
`agent`. So a steer (`steer.sent`, and whatever namespaced events #28 adds),
a cancel request, a budget trip or a reap step wakes the coordinator without
naming steer anywhere, while transcript events (progress only) do not. An
agent cannot spam wakes by printing a dotted kind, because agent-origin rows
are excluded.

(a) misses steers. (b) wakes on every tool call, which the coordinators
design already rejected.

The count, not the newest event ID, is fingerprinted: events are
append-only, so any newly visible notice raises the count, whereas a Postgres
`serial` ID can become visible after a higher one was read (concurrent
writers), which would hide a notice behind an unchanged maximum. (Revised
after design review round 1, finding F3.)

Only non-terminal workers are checked for notices. A terminal worker's own
fields already changed when it ended, and steering a terminal run is refused.

The cursor keeps its `c1.` format (8-byte fingerprints). A cursor issued
before this change matches nothing, so every worker reads as changed once: a
repeat, never a miss.

**Reversibility:** the notice rule is one predicate.

## D6. How does `wait --parent` work, and where does the loop run?

**Answered by:** agent

**Options considered:** (a) a server long-poll route; (b) the CLI polls the
existing worker list with its cursor.

**Answer:** (b). The SDK gains `waitForCoordinatorChange`, which polls
`GET /coordinators/:id/runs?changedSince=` every 5 s, tolerating transient
errors like `waitForRun` does, until the list is non-empty or the timeout
passes. The server computes every mark (attention, stall) on each read, so
no coordinator runs a timer of its own, and no new route, long-lived HTTP
request or proxy timeout is involved.

**Reversibility:** a long-poll route can be added later behind the same CLI.

## D7. What does `warren wait --parent` print and return?

**Answered by:** agent

**Answer:** `warren wait --parent <id> [--changed-since <cursor>]
[--timeout <duration>]`.

- Without `--changed-since`, the first read is the baseline: it waits for the
  next change after the call.
- `--timeout` takes a duration (`90s`, `10m`, `1h30m`) or bare seconds, as
  `wait <run-id> --timeout` does. Default 30 minutes, at most 24 hours.
- On a change: the worker-list body (changed workers only) plus
  `timedOut: false`. On timeout: the same shape with `runs: []`,
  `timedOut: true` and the cursor to resume from. Exit 0 in both cases,
  because a timeout is the expected backstop return, not a failure.
- `<run-id>` and `--parent` are mutually exclusive (usage error, exit 2), and
  `--summary` does not combine with `--parent`.

**Reversibility:** additive flags on an existing command.

## D8. Do we need a migration?

**Answered by:** agent

**Answer:** no. Attention is derived at read time from existing columns,
events and questions. The open-question lookup filters by `state = 'open'`
(indexed) and a run-ID list; the event lookups use the `(run_id, seq)` index.

## D9. How do clients detect the feature?

**Answered by:** agent

**Answer:** `GET /instance` advertises `capabilities.coordinatorAttention:
true` to an operator, next to `coordinators`.

## D10. Is `warren runs` without `--parent` affected?

**Answered by:** agent

**Answer:** no. Attention belongs to the coordinator worker list. `GET /runs`
and the public projection are unchanged.

## D11. How does this stay out of #28's way?

**Answered by:** agent

**Answer:** new code lives in new modules (`src/coordinators/attention.ts`,
`src/runs/heartbeat.ts`, `src/client/coordinator-wait.ts`,
`src/cli/commands/wait-parent.ts`). Shared files get small, additive edits
(the contract table, the `wait` registration, the instance facts). No
migration, no new event kind. Steer wakes `wait --parent` through D5 without
any steer-specific code, whichever event kinds #28 adds, provided they are
namespaced.
