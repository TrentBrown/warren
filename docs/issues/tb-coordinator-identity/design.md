# Design - tb-coordinator-identity

**Status:** draft

Source: `interview.md` D1-D12 (all agent-answered under goal autonomy), the
design sections "Coordinator identity" and "Waiting" of TrentBrown/warren#21,
and TrentBrown/warren#23.

## Problem

A coordinating agent session (Claude Code or Codex in a terminal, CI, or a T3
manager thread) dispatches Warren workers but has no durable handle on them.
`warren run` returns one run ID at a time. When the coordinator restarts or
its conversation is compacted, it loses the list of its workers. Codex has no
background notification, so it must poll, and today the only list is
`GET /runs`, which returns every run on the instance with offset pagination
and no way to ask "what changed since I last looked".

The upcoming `warren steer` work also needs to record who sent a steer. Warren
has one operator principal, so nothing today distinguishes one coordinator
from another.

## Intent

1. `warren coordinator start` returns a durable, server-backed coordinator ID
   that is Warren's own (not a T3 thread ID).
2. Dispatch (`POST /runs`, `warren run --parent <id>`) records the parent
   coordinator on the run.
3. `warren runs --parent <id> [--changed-since <cursor>]` returns the
   coordinator's workers and a next cursor, so a coordinator can resume after
   a restart or compaction and a Codex coordinator can poll once per turn.
4. The coordinator ID can serve as the sender identity of the later
   `warren steer` work without this issue building steer.
5. HTTP API, OpenAPI and the CLI reference document all of it.

## Chosen shape

### Coordinator record (D1, D2)

- New table `coordinators` in SQLite and Postgres (RLS enabled on Postgres):
  `id` (text primary key, `crd_` plus the 12-character base32 suffix from
  `src/core/ids.ts`), `label` (nullable text, at most 200 characters),
  `created_at` (ISO 8601 text), `created_by` (text: the admitted actor kind,
  `operator` today). Index on `created_at`.
- Domain module `src/coordinators/` owns creation, lookup, listing, the
  worker-list read and the cursor. Handlers and the CLI call it; nothing
  re-implements it (AGENTS.md "Single source of truth").
- `requireCoordinator(id)` is the one existence check. Dispatch uses it now;
  steer will use it for its sender.

### HTTP surface (D3, D6, D9, D11)

| Route | Policy | Result |
|---|---|---|
| `POST /coordinators` `{label?}` | `dispatch` | 201 `{coordinator}` |
| `GET /coordinators?limit=` | `readOperator` | 200 `{coordinators}`, newest first, default 50, at most 500 |
| `GET /coordinators/:id` | `readOperator` | 200 `{coordinator}`; 404 unknown |
| `GET /coordinators/:id/runs?changedSince=` | `readOperator` | 200 `{coordinatorId, runs, total, cursor}`; 404 unknown; 400 malformed cursor |

- `POST /runs` accepts `coordinatorId`. A malformed ID is 400; an unknown one
  is 404 (the same class as an unknown agent); a coordinator already holding
  500 workers is 409 `coordinator_worker_limit`. Each refusal happens before
  any spawn side effect, so no run row is created.
- `runs.coordinator_id` (nullable text, no foreign key, index on
  `(coordinator_id, created_at)`). Operators see `coordinatorId` on run rows;
  it is not in `PUBLIC_RUN_FIELDS`, so spectators do not.
- Worker summaries: `id`, `agentName`, `projectId`, `state`,
  `failureReason`, `prUrl`, `prState`, `branch`, `costUsd`, `createdAt`,
  `startedAt`, `endedAt`. Oldest first (`created_at`, then `id`).
- `GET /instance` advertises `capabilities.coordinators: true`.

### Inheritance (D5)

The infra-lost auto-retry and the provider retry copy the source run's
`coordinatorId` onto the replacement run. Explicit continue, replicate and
rescue dispatches carry only the `coordinatorId` the request states.

### Change cursor (D7, D8)

A stateless fingerprint cursor:

- For each worker, digest = first 8 bytes of SHA-256 over the coordinator
  ID, the run ID and the JSON of `[state, failureReason, prUrl, prState,
  endedAt]`.
- Cursor = `c1.` + base64url (no padding) of the sorted digests.
- `changedSince` returns the workers whose current digest is absent from the
  cursor: new workers and workers whose fingerprinted fields changed. The
  response always carries a fresh cursor over every worker.
- Malformed cursor (wrong prefix, bad base64url, length not a multiple of 8)
  is 400. A cursor from another coordinator matches nothing, so every worker
  reads as changed: a repeat, never a miss.
- Dispatch refuses a 501st worker (409), keeping a cursor near 5.5 KB.

### CLI (D3, D4, D6, D10)

- `warren coordinator start [--label <text>]`, `warren coordinator show <id>`,
  `warren coordinator list [--limit <n>]`.
- `warren run ... --parent <coordinator-id>` forwards `coordinatorId`.
- `warren runs [--parent <id> [--changed-since <cursor>]] [--project <id> |
  --agent <name>] [--limit <n>]`. With `--parent` it calls
  `GET /coordinators/:id/runs`; without it, `GET /runs`. `--changed-since`
  without `--parent` is a usage error (exit 2), as are `--parent` with
  `--project` or `--agent`.
- JSON output (D10, mandate constraint 2). #22's draft design
  (`docs/issues/tb-cli-json-output/design.md` on branch
  `tb-cli-json-output`, not yet committed or approved) defines the contract:
  a global `--json` equal to `--output json`; every json-mode stdout line is a
  `warren.cli/v1` record (`result` with `data`, or `error` with
  `{code, message, hint?}` and `exitCode`); `writeResult` and
  `commandFailure` route through it; each command has a `JSON_CONTRACT`
  entry, and a test fails when one is missing. This branch follows it by
  construction:
  - every new command writes its success document only through
    `writeResult`, its failures only through `commandFailure`, and its usage
    errors only through one shared helper that writes to stderr and exits 2;
    no new command writes to stdout directly or adds an output flag;
  - the success document of `runs --parent` is the HTTP body; of
    `coordinator start|show` it is `{coordinator}`; of `coordinator list` it
    is `{coordinators}`; of `runs` without `--parent` it is the `GET /runs`
    body. These become the `data` of the `result` record under #22;
  - merge order: this PR merges after #22 (the manager's stated order).
    The final candidate (the FEATURE candidate that reaches acceptance)
    must sit on a base that contains #22: the branch is rebased onto `main`
    after #22 merges, the new commands get `JSON_CONTRACT` entries, and CLI
    tests run them with `--json`. Until then, slice candidates and review
    rounds may proceed on the current base. If everything else is ready and
    #22 has not merged, the run does not declare a ready PR: it parks behind
    the open PR with "#22 not yet merged; rebase and `JSON_CONTRACT` entries
    pending" as the listed blocker.
- Today, without #22, `--output json` prints the success document indented,
  `ndjson` prints it as one line, and `pretty` prints a table; errors go to
  stderr with the stable exit codes.
- New command code lives in new files (`src/cli/commands/coordinator.ts`,
  `src/cli/commands/runs.ts`) with one registration call each; the edits in
  `src/cli/main.ts` and `src/cli/register-run-commands.ts` stay to a few
  lines.
- SDK (`src/client/`): `createCoordinator`, `getCoordinator`,
  `listCoordinators`, `listCoordinatorRuns`, and `coordinatorId` on
  `CreateRunInput` and `RunRow`. New methods go in a new client module if
  `client.ts` would exceed its size budget.

### Steer readiness (D12)

The steer work stores a sender coordinator ID and validates it with
`requireCoordinator`; the record's `createdBy` and `label` say who sent it.
Nothing here touches `POST /runs/:id/steer`.

## Alternatives considered

- Client-invented opaque IDs (D1b): no validation, no sender facts.
- `GET /runs?parent=` (D6a): mixes a cursor contract into an offset-paginated
  public list.
- A per-run revision column (D7a): about forty write paths to keep in step.
- The events high-water mark (D7b): every running worker reads as changed.
- Server-side cursor snapshots (D7d): writes on reads and a retention policy.
- An environment-variable fallback for `--parent` (D4): silent mis-tagging.
- Coordinator lifecycle and free-form metadata (D2b, D2c): no consumer yet;
  metadata invites storing thread IDs.

## Constraints

- Mandate constraints, verbatim in substance:
  1. Do not build `warren steer`.
  2. New commands support `--json` and follow #22's contract; no different
     shape (see CLI above).
  3. Keep the edits to `src/cli/main.ts` and
     `src/cli/register-run-commands.ts` small.
  4. Migrations for both SQLite and Postgres.
  5. Branch `tb-coordinator-identity` from `origin/main` (done at
     `9a91ba53`); open the PR before boundary review round 1; keep the check
     arguments (`gate.execute` configuration and verification commands)
     stable across review rounds.
  6. Stop at a ready, unmerged PR: no merge, release, deploy or Playpen
     change.
  7. If boundary review reaches round 6, hand back and report instead of
     continuing.
- AGENTS.md: wire vocabulary in `src/core/`; handlers are thin over domain
  modules; `check:layers`, `check:rls`, `check:size` (500 lines per new
  file), `check:dups`, `gen:docs:check`, `gen:openapi:check`,
  `gen:cli-ref:check`; Biome complexity ceiling 15; kebab-case filenames.
- Docs are a public surface: `docs/http-api.md`, `docs/openapi.yaml`,
  `docs/cli-reference.md` regenerate from code; a new design record goes in
  `docs/design/` with a row in `docs/design/README.md`.

## Open risks

- #22's contract is a draft and may change before it merges. Mitigation:
  the new commands touch output only through the three shared writers, so a
  changed contract changes them with no command-level edit; the rebase step
  above adds their `JSON_CONTRACT` entries.
- Concurrent dispatches can push a coordinator past 500 workers by the number
  in flight. The list and cursor remain correct; only the size bound is soft.
- A fingerprint ignores changes outside its five fields (cost, preview
  state). That is the intended semantics; a coordinator reads a worker in full
  with `warren show`.
- Postgres and SQLite must agree on ordering and on the new index; the drift
  test and the Postgres test lane cover both.

## Changes
