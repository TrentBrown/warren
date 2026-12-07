# Spec - tb-coordinator-identity

**Feature:** `tb-coordinator-identity`
**Created:** 2026-12-07

## Summary

Deliver TrentBrown/warren#23 as `design.md` describes: a durable,
server-backed coordinator ID (`warren coordinator start`), a parent
coordinator tag on dispatch (`POST /runs` `coordinatorId`,
`warren run --parent`), and a coordinator worker list with a change cursor
(`GET /coordinators/:id/runs`, `warren runs --parent [--changed-since]`),
documented in the HTTP API, OpenAPI and CLI references. The coordinator ID is
ready to serve as the steer sender identity; steer itself is not built.

## Definition of Done

The global Definition of Done in the software development workflow applies.
It is `resources/protocol/DEFINITION-OF-DONE.md` in the workflow plugin, and
boundary reviewers receive it with the review packet. Project-specific:

- `bun run check:all` passes on the final head (the repo's 12 gates), and the
  Postgres lane (`bun run test:pg`) passes for the new repo and handler tests.
- Migrations exist for SQLite and Postgres, generated with
  `bun run db:generate`; the Postgres table has row level security.
- `docs/http-api.md`, `docs/openapi.yaml` and `docs/cli-reference.md` are
  regenerated from code; a design record `docs/design/coordinators.md` has a
  row in `docs/design/README.md`.
- No change to `POST /runs/:id/steer`, the console UI or plan-runs.
- The final candidate is rebased onto a `main` that contains #22 (design.md
  CLI section); otherwise the run parks instead of declaring a ready PR.

## Failure model

Handled conditions:
- FM1. Coordinator creation with no body, an empty JSON object, or a `label`
  string of 1 to 200 characters, by a caller holding the `dispatch`
  capability.
- FM2. Dispatch through `POST /runs` with no `coordinatorId`, or with the ID
  of an existing coordinator that holds at most 499 workers.
- FM3. A worker list read for an existing coordinator holding 0 to 500
  workers, with no `changedSince`, or with a cursor this server issued for
  that coordinator, or a well-formed cursor issued for another coordinator.
- FM4. Worker changes in the fingerprinted fields (`state`, `failureReason`,
  `prUrl`, `prState`, `endedAt`) between two reads, and new workers.
- FM5. Automatic replacement runs (infra-lost retry, provider retry) of a
  tagged worker.
- FM6. SQLite and Postgres stores.

Outside the model, Warren detects and refuses with a clear error and stores
nothing:
- A `label` that is not a string, is empty, or exceeds 200 characters: 400.
- A `coordinatorId` on dispatch that is not a string in the `crd_` ID shape:
  400; well-formed but unknown: 404; a coordinator already holding 500
  workers: 409 with code `coordinator_worker_limit`. No run row is created in
  each case.
- An unknown coordinator on `GET /coordinators/:id` or
  `GET /coordinators/:id/runs`: 404.
- A malformed `changedSince` (missing `c1.` prefix, invalid base64url, or a
  decoded length that is not a multiple of 8 bytes): 400.
- A caller without the `readOperator` capability (spectator) on the
  coordinator reads, or without `dispatch` on creation: 403; no credential
  under token auth: 401.
- CLI misuse (`--changed-since` without `--parent`, `--parent` together with
  `--project`, `--agent` or `--limit`, a non-positive `--limit`): exit 2
  before any request. The worker list is never truncated, so a cursor never
  advances past an unseen worker.

Not handled (documented, not refused):
- Concurrent dispatches may push a coordinator past 500 workers by the number
  in flight; list and cursor stay correct.
- Changes outside the five fingerprinted fields do not mark a worker changed.

## Acceptance Criteria

- **AC1.** `POST /coordinators` creates a coordinator and returns 201
  `{coordinator: {id, label, createdAt, createdBy}}` with an ID matching
  `crd_` plus 12 base32 characters and `createdBy: "operator"`;
  `GET /coordinators/:id` returns the same record; `GET /coordinators` lists
  coordinators newest first with a `limit` of at most 500 (default 50). The
  FM1 refusals and the 403/404 cases of the failure model hold. A
  coordinator and its workers' tags remain readable after the store is
  closed and reopened (a server restart).
  `warren coordinator start [--label]`, `show <id>` and `list [--limit]`
  drive these routes.
- **AC2.** `POST /runs` with `coordinatorId` of an existing coordinator
  records it on the run: `GET /runs/:id` shows `coordinatorId` to an
  operator and omits it for a spectator. The 400, 404 and 409 refusals of the
  failure model create no run row. `warren run ... --parent <id>` sends
  `coordinatorId`.
- **AC3.** `GET /coordinators/:id/runs` without `changedSince` returns
  `{coordinatorId, runs, total, cursor}` where `runs` holds every worker of
  that coordinator (and no other run), oldest first, each with exactly the
  summary fields `id`, `agentName`, `projectId`, `state`, `failureReason`,
  `prUrl`, `prState`, `branch`, `costUsd`, `createdAt`, `startedAt`,
  `endedAt`; `total` is the worker count and `cursor` starts with `c1.`.
- **AC4.** With `changedSince` set to a cursor from a previous read of the
  same coordinator, the response lists exactly the workers that are new or
  whose fingerprinted fields changed since that read (FM4), each at most once,
  with a fresh cursor; with no change it lists 0 workers. A cursor from
  another coordinator lists every worker. A malformed cursor is a 400.
- **AC5.** The stored replacement run of an infra-lost retry and of a
  provider retry of a worker carries the worker's `coordinatorId` and appears
  in the coordinator's worker list; a continue, replicate or rescue dispatch carries
  only a `coordinatorId` stated in its request (FM5).
- **AC6.** `warren runs --parent <id> [--changed-since <cursor>]` prints the
  worker-list body of AC3 and AC4 as one compact JSON line in the default
  `ndjson` mode and a table in `pretty` mode, and exits 0; in `json` mode
  (`--output json` or `--json`) it follows AC10. `warren runs` without
  `--parent` lists recent runs through `GET /runs` with `--project`,
  `--agent` and `--limit`. The failure model's CLI misuse cases exit 2
  before any request; an unknown coordinator exits 1 with the server error
  on stderr.
- **AC7.** `GET /instance` reports `capabilities.coordinators: true`. The
  regenerated `docs/http-api.md`, `docs/openapi.yaml` and
  `docs/cli-reference.md` contain the 4 coordinator routes, the
  `coordinatorId` dispatch field and the 2 new CLI command groups, and the
  design record states how the steer work uses the coordinator ID as its
  sender identity.
- **AC8.** The SQLite and Postgres migrations create the `coordinators`
  table, the nullable `runs.coordinator_id` column and the
  `(coordinator_id, created_at)` index; the Postgres table has row level
  security; the coordinator repo and worker-list tests pass on both dialects.
- **AC9.** The delivered PR targets `main` of TrentBrown/warren, is open, not
  a draft and not merged, and a comment on TrentBrown/warren#23 gives its URL
  and a short summary.
- **AC10.** The final candidate's base contains #22's merged `--json`
  contract, and the new commands follow it: `warren coordinator start|show|list`
  and `warren runs` (with and without `--parent`) each have a `JSON_CONTRACT`
  entry, and with `--json` each prints exactly 1 `warren.cli/v1` `result`
  record whose `data` is the success document named in design.md, or 1
  `error` record on failure with the exit code unchanged. The new commands
  write to stdout only through `writeResult` and report failures only through
  `commandFailure` or the shared usage-error helper.

## Rubric

| # | Criterion | Pass | Fail | Evidence |
|---|-----------|------|------|----------|
| R1 | AC1 coordinator routes | Handler tests: create with no body, `{}` and a 200-character label each return 201 with the AC1 shape (ID pattern, `createdBy: "operator"`); get returns the same record; list returns 3 created coordinators newest first and honors `limit=2`; with 51 coordinators a list without `limit` returns exactly 50; label of 0 or 201 characters, or a number, is 400; `limit=0` and `limit=501` are 400; unknown ID is 404 on get; a spectator (public auth mode) is 403 on create, get and list; a request without a credential under token auth is 401 | Pass condition not met, including a missing test | `bun test src/server/handlers/coordinators*.test.ts` output |
| R2 | AC2 dispatch tag | Handler tests: dispatch without `coordinatorId` succeeds and records null; dispatch with an existing coordinator stores `coordinatorId` (operator `GET /runs/:id` shows it; the spectator projection lacks the key); malformed ID is 400, unknown is 404, a coordinator with 500 workers is 409 `coordinator_worker_limit`, and in each of the 3 refusals the runs table count is unchanged and the test's fake runtime provider records 0 spawn calls; a CLI test shows `warren run --parent` sends `coordinatorId` and `warren run` without it sends none | Pass condition not met | Test output |
| R3 | AC3 worker list | A test with 2 coordinators and an untagged run: the list for coordinator A returns only A's 3 workers in creation order with exactly the 12 summary keys, `total` 3 and a `c1.` cursor; a coordinator with 0 workers returns `runs: []`, `total` 0 and a `c1.` cursor, and re-reading with that cursor lists 0; unknown coordinator is 404; a spectator is 403; no credential under token auth is 401 | Pass condition not met | Test output |
| R4 | AC4 change cursor | Tests: re-reading with the returned cursor lists 0 workers; 5 separate tests each change exactly 1 fingerprinted field (`state`, `failureReason`, `prUrl`, `prState`, `endedAt`) on 1 worker and the next read lists exactly that worker; a newly tagged worker is listed; a change to `state` on 1 worker plus 1 new worker lists exactly those 2; after only `costUsd` changes it lists 0; a cursor from coordinator B lists all of A's workers; 3 malformed cursors (no prefix, bad base64url, 7-byte payload) are 400 | Pass condition not met | Test output |
| R5 | AC5 inheritance | Tests: an infra-lost retry and a provider retry of a tagged worker each create a stored replacement run whose `coordinatorId` equals the worker's (read back from the runs repo) and which `listCoordinatorWorkers` returns; a continue, a replicate and a rescue dispatch of a tagged source run each record null without `coordinatorId` and record the stated ID with one | Pass condition not met | Test output |
| R6 | AC6 CLI | CLI tests: `runs --parent` prints the body as 1 compact JSON line in the default ndjson mode and a table in pretty mode; `--changed-since` forwards the cursor; `--changed-since` alone, `--parent` with `--project`, `--parent` with `--agent`, `--parent` with `--limit 10`, and `--limit 0` each exit 2 without a request; an unknown coordinator exits 1; `runs` without `--parent` calls `GET /runs` forwarding `--project`, `--agent` and `--limit`; `coordinator start --label x` posts the label; `coordinator show <id>` and `coordinator list --limit 5` call their routes. json mode is checked by R11 | Pass condition not met | `bun test src/cli/commands/coordinator.test.ts src/cli/commands/runs.test.ts` output |
| R7 | AC7 docs and capability | `gen:docs:check`, `gen:openapi:check` and `gen:cli-ref:check` pass; `docs/http-api.md` and `docs/openapi.yaml` each list the 4 routes individually (`POST /coordinators`, `GET /coordinators`, `GET /coordinators/:id` or `{id}`, `GET /coordinators/:id/runs` or `{id}/runs`) and the `coordinatorId` dispatch field; `docs/cli-reference.md` lists `coordinator start`, `coordinator show`, `coordinator list`, `runs` and the `--parent` option of `run`; an instance test asserts `capabilities.coordinators: true`; `docs/design/coordinators.md` has a steer-sender section and a `docs/design/README.md` row | Pass condition not met | Gate output; `grep` output per item; test output |
| R8 | AC8 migrations both dialects | The SQLite and Postgres migration SQL create the table, column and index; `check:rls` passes; the drift test passes; the coordinator repo test and the worker-list test pass under `bun run test:pg`; a SQLite file-store test creates a coordinator and a tagged run, closes and reopens the store, and reads back the coordinator, the run's `coordinatorId` and the worker list | Pass condition not met, including Postgres unavailable with no recorded evidence | Migration files; gate output; `test:pg` output; test output |
| R9 | DoD gates | `bun run check:all` passes on the final head, and every hosted CI check on the PR head completes successfully | Pass condition not met, including a red, pending or absent CI check | Gate log; CI checks |
| R10 | AC9 PR state and comment | `gh pr view` shows base `main`, state OPEN, isDraft false, not merged; a comment on warren#23 has the PR URL | Pass condition not met | `gh pr view --json baseRefName,state,isDraft,mergedAt`; comment URL |
| R11 | AC10 JSON contract | On the final head (rebased onto a `main` that contains #22): the `JSON_CONTRACT` completeness test passes with entries for the 2 new command groups; CLI tests run `coordinator start`, `coordinator show`, `coordinator list`, `runs` and `runs --parent` with `--json` and each parses to exactly 1 `warren.cli/v1` record (`result` with the named `data`); with `--json`, an unknown coordinator gives 1 `error` record with exit 1, and `runs --changed-since c1.x` without `--parent` gives 1 `error` record with exit 2 and no request; `grep` finds no direct `stdout.write` in the 2 new command modules | Pass condition not met, including #22 absent from the base | Test output; `git merge-base --is-ancestor <#22 merge commit> HEAD`; `grep` output |

## Changes

Append spec amendments here. Do not remove or weaken original criteria.
