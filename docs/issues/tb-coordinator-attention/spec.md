# Spec - tb-coordinator-attention

**Feature:** `tb-coordinator-attention`
**Created:** 2026-12-07

## Summary

Deliver TrentBrown/warren#27 as `design.md` describes: the coordinator worker
list (`GET /coordinators/:id/runs`, `warren runs --parent`) marks each worker
that needs attention (`question`, `failed`, `pr_ready`, `stalled`); stalled
uses the heartbeat watchdog's heartbeat and a per-project threshold
(`attention.stallAfterMinutes`, default 20); the change cursor also covers
attention and Warren lifecycle ("notice") events, so a steer wakes a waiting
coordinator; and `warren wait --parent <id> [--changed-since] [--timeout]`
returns on any worker change or on timeout with a resume cursor. HTTP,
OpenAPI and CLI references and the coordinators design record document it.

## Definition of Done

The global Definition of Done in the software development workflow applies.
It is `resources/protocol/DEFINITION-OF-DONE.md` in the workflow plugin, and
boundary reviewers receive it with the review packet. Project-specific:

- `bun run check:all` passes on the final head (the repo's 12 gates), and the
  Postgres lane (`bun run test:pg`) passes for the new repo methods and the
  attention service tests.
- No migration, no new table or column, no new event kind, no new HTTP route.
- The watchdog's force-fail behavior is unchanged: its existing tests pass
  unmodified except for the import of the moved heartbeat function.
- `docs/http-api.md`, `docs/openapi.yaml` and `docs/cli-reference.md` are
  regenerated from code; `docs/design/coordinators.md` documents attention,
  the stall rule, the notice rule and `wait --parent`.
- No change to `POST /runs/:id/steer`, the console UI, plan-runs or
  `GET /runs`.

## Failure model

Handled conditions:
- FM1. A worker list read for an existing coordinator with 0 to 500 workers
  in any mix of the five run states, with or without open questions whose
  `runId` names a worker, on SQLite and Postgres.
- FM2. An unfinished (`queued` or `running`) worker with 0 or more persisted
  events of any kind and origin; with no events its heartbeat is
  `startedAt`, else `createdAt`.
- FM3. A worker's project with no `.warren/config.yaml`, a config without an
  `attention` block, a valid `attention.stallAfterMinutes` from 1 to 1440, a
  config file that fails to parse, a project row that no longer exists, or a
  worker with no project; every case other than a valid value uses the
  20-minute default.
- FM4. Between two reads: a worker's state, failure reason, PR fields or end
  time change; its attention reasons change (including a running worker
  crossing the stall threshold with no write); the set of its open
  questions changes; or a non-terminal worker gains a notice event (kind
  containing `.`, origin not `agent`).
- FM5. `warren wait --parent` against a coordinator whose workers change
  before the timeout, or do not change at all, with transient server errors
  (connection refused, 5xx) during polling.

Outside the model, Warren detects and refuses with a clear error:
- An `attention.stallAfterMinutes` that is not an integer from 1 to 1440, or
  an unknown key in the `attention` block: the config fails schema
  validation and is reported by the existing config error path; the worker
  list uses the default for that project (FM3).
- Unknown coordinator: 404; malformed `changedSince`: 400 (unchanged).
- CLI misuse: `wait` with both `<run-id>` and `--parent`, with neither,
  `--changed-since` without `--parent`, `--summary` with `--parent`, or a
  `--timeout` that is not a positive duration or number of seconds, or (with
  `--parent`) above 24 hours: exit 2 before any request.
- A non-transient error while waiting (404, 400, 401/403): exit 1 with an
  `error` record, as `wait <run-id>` does.

Not handled (documented, not refused):
- A transcript-only silence longer than the threshold reads as stalled even
  if the agent is busy inside one tool call or one streamed turn.
- Events appended to a terminal worker after it ended do not wake
  `wait --parent`, and lifecycle events with a bare (undotted) kind are
  progress only.

## Acceptance Criteria

- **AC1.** Each worker in `GET /coordinators/:id/runs` carries
  `attention`, an array holding, in the order `question`, `failed`,
  `pr_ready`, `stalled`, exactly the reasons whose rules (design.md
  "Attention reasons") hold for it, and the body carries `needsAttention`,
  the number of listed workers with a non-empty `attention`.
- **AC2.** A `queued` or `running` worker is `stalled` exactly when its newest
  persisted event of every kind and origin (FM2), or `startedAt` (else
  `createdAt`) when it has none, is at least the threshold old; the threshold
  is its project's `attention.stallAfterMinutes` minutes, else 20 minutes
  (FM3). Stalled never changes the worker's state.
  The watchdog and the stall mark use one heartbeat function.
- **AC3.** With `changedSince` from a previous read, a worker is listed when
  one of the FM4 changes happened, including a stall crossing with no write, a change
  in the set of its open questions, and a new notice event on a non-terminal
  worker; a new transcript event (kind without
  `.`) or an agent-origin dotted event alone does not list it.
- **AC4.** `warren wait --parent <id> [--changed-since <cursor>]
  [--timeout <duration>]` returns the changed workers and a cursor as soon as
  a poll lists at least one, or after the timeout with `runs: []`,
  `timedOut: true` and a cursor; it exits 0 in both cases. Without
  `--changed-since` it waits for a change after its first read. Transient
  errors during polling are retried. `--timeout` accepts durations (`90s`,
  `10m`, `1h30m`) or bare seconds; the `--parent` default is 30 minutes.
  `wait <run-id>` keeps its behavior and also accepts a duration.
- **AC5.** `warren runs --parent` and `warren wait --parent` follow the
  `warren.cli/v1` contract: with `--json` each prints exactly 1 `result`
  record (data as in design.md) or 1 `error` record; their `JSON_CONTRACT`
  entries describe the attention fields, the `wait` forms and `timedOut`;
  pretty output shows an attention column and, for a timed-out wait,
  `no change within <duration>`. The failure model's CLI misuse cases exit 2
  with no request sent.
- **AC6.** `GET /instance` reports `capabilities.coordinatorAttention: true`
  to an operator; the regenerated `docs/http-api.md` notes the
  `GET /coordinators/:id/runs` row with `attention` and `needsAttention`;
  `docs/openapi.yaml` declares both fields; `docs/cli-reference.md` lists the
  `wait --parent`, `--changed-since` and `--timeout` options; the design
  record documents the `attention.stallAfterMinutes` key; `docs/design/coordinators.md` documents attention,
  stall, the notice rule and the wait loop.
- **AC7.** The delivered PR targets `main` of TrentBrown/warren, is open, not
  a draft and not merged; a comment on TrentBrown/warren#27 gives its URL.

## Rubric

| # | Criterion | Pass | Fail | Evidence |
|---|-----------|------|------|----------|
| R1 | AC1 attention reasons | Service tests on both dialects: with workers in each state, `question` appears only for a worker with an open question (not for an answered or withdrawn one, nor for a question on an untagged run); `failed` for each failed worker; `pr_ready` only for a succeeded worker with `prState` open (not merged, not closed, not a running worker with an open PR); a worker matching 2 reasons lists both in the fixed order; others have `[]`; `needsAttention` equals the count of non-empty lists for a full read and for a `changedSince` read | Pass condition not met | `bun test src/coordinators/*.test.ts` and `bun run test:pg` output |
| R2 | AC2 stall rule | Tests with an injected clock: a running worker whose newest event is threshold−1 s old is not stalled and at threshold is stalled; with no events, `startedAt` is the anchor; a transcript, a dotted and an agent-origin event each reset it; a queued worker with no events stalls on `createdAt`; a succeeded, failed and cancelled worker past the threshold are not stalled; a project with `stallAfterMinutes: 5` stalls at 5 min and its neighbour without config at 20; a malformed config, a missing project row and a null project each use 20; the worker's `state` is still `running` after the read; the watchdog imports the heartbeat from `src/runs/heartbeat.ts` (grep) and its test suite passes | Pass condition not met | Test output; `grep` output |
| R3 | AC3 change detection | Cursor tests: a re-read lists 0; a stall crossing with no write lists the worker; a new open question lists it; a second open question on the same worker lists it again; answering one of the two lists it again; a new `steer.sent` event (origin NULL) on a running worker lists it; a new `text`, `tool_use` or `state_change` event lists 0; an agent-origin `steer.sent` lists 0; the existing 5 field-change tests still pass | Pass condition not met | Test output |
| R4 | AC4 wait --parent | SDK tests with a fake client and injected clock/sleep: returns on the first poll that lists workers with `timedOut: false`; returns after the timeout with `runs: []`, `timedOut: true` and the last cursor; without `changedSince` the first read is a baseline not returned; a connection error and a 503 during polling are retried; a 404 is thrown. CLI tests: both outcomes exit 0; `--timeout 90s`, `--timeout 10m` and `--timeout 30` parse to 90 000, 600 000 and 30 000 ms; the default is 1 800 000 ms; `wait <run-id> --timeout 2m` passes 120 000 ms to `waitForRun` | Pass condition not met | Test output |
| R5 | AC5 CLI contract | CLI tests: `runs --parent --json` and `wait --parent --json` (change and timeout) each print exactly 1 `warren.cli/v1` `result` record with the documented keys; an unknown coordinator gives 1 `error` record and exit 1; the 6 misuse cases (run-id plus `--parent`, neither, `--changed-since` without `--parent`, `--summary` with `--parent`, `--timeout 0`, `--timeout 25h` with `--parent`) exit 2 with no request; pretty output includes the attention column and `no change within`; the `JSON_CONTRACT` completeness and conformance tests pass | Pass condition not met | Test output |
| R6 | AC6 docs and capability | `gen:docs:check`, `gen:openapi:check` and `gen:cli-ref:check` pass; `grep` finds `attention` and `needsAttention` in the `/coordinators/:id/runs` row of `docs/http-api.md` and in `docs/openapi.yaml` (CoordinatorWorker and CoordinatorRuns schemas), `stallAfterMinutes` in the design record, and `--parent`, `--changed-since` and `--timeout` under `wait` in `docs/cli-reference.md`; an instance test asserts `capabilities.coordinatorAttention: true`; `docs/design/coordinators.md` has an attention section naming the 4 reasons, the 20-minute default, the notice rule and the wait loop | Pass condition not met | Gate output; `grep` output; test output |
| R7 | DoD gates | `bun run check:all` passes on the final head, `bun run test:pg` passes, and every hosted CI check on the PR head completes successfully | Pass condition not met, including a red, pending or absent CI check | Gate log; CI checks |
| R8 | AC7 PR state and comment | `gh pr view` shows base `main`, state OPEN, isDraft false, not merged; a comment on warren#27 has the PR URL | Pass condition not met | `gh pr view --json baseRefName,state,isDraft,mergedAt`; comment URL |

## Changes

Append spec amendments here. Do not remove or weaken original criteria.
