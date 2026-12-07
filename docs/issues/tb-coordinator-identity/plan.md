# Plan - tb-coordinator-identity

**Feature:** `tb-coordinator-identity`
**Spec:** [`spec.md`](spec.md)
**Design:** [`design.md`](design.md)
**Interview:** [`interview.md`](interview.md)
**Created:** 2026-12-07

## Inputs

- `spec.md` controls scope, required behavior, and rubric mapping.
- `design.md` supplies the chosen architecture, constraints, and boundaries.
- `interview.md` supplies supporting examples, rationale, references, and edge cases.

## Strategy

Build bottom-up along the questions-inbox pattern: storage, domain module,
HTTP routes, SDK, CLI, docs. Every new behavior gets a test in the same step.
New code lives in new files because `src/runs/spawn/dispatch.ts`,
`src/db/repos/runs.ts` and `src/client/client.ts` are at the size budget.
The dispatch change is a small validation hook in the `POST /runs` handler
plus one field threaded through `spawnRun` to `RunsRepo.create`. The CLI
commands use only the shared output writers (design.md CLI section), so the
#22 rebase is mechanical.

## Steps

- **P1.** Storage: `coordinators` table in `src/db/schema/coordinators-sqlite.ts`
  and `coordinators-postgres.ts` (re-exported), `runs.coordinator_id` column
  and `(coordinator_id, created_at)` index in both dialects, table and index
  names in `columns.ts`, drift-test entries, `bun run db:generate` for both
  dialects, Postgres RLS statement, `crd` prefix in `src/core/ids.ts`.
  **Advances:** R8.
- **P2.** Repo `src/db/repos/coordinators.ts` (insert, get, list newest
  first, count workers, list workers oldest first) wired in
  `src/db/repos/index.ts`; tests on SQLite and Postgres, plus a SQLite
  file-store close-and-reopen test. **Advances:** R1, R3, R8.
- **P3.** Domain `src/coordinators/`: `createCoordinator` (label rules),
  `requireCoordinator`, `listCoordinators`, `assertCoordinatorAccepts`
  (shape, existence, 500-worker limit with `CoordinatorWorkerLimitError` →
  409), `listCoordinatorWorkers` (summary projection and cursor), cursor
  encode/decode/match in `cursor.ts`; wire names in `src/core/`. Unit tests.
  **Advances:** R1, R2, R3, R4.
- **P4.** HTTP: `src/server/handlers/coordinators.ts` and the 4
  `ROUTE_TABLE` entries; `api-paths.ts`; error mapping; `GET /instance`
  capability; `POST /runs` `coordinatorId` validated before spawn and
  threaded `spawnRun` → `RunsRepo.create`; run projection stays
  operator-only. Handler tests, including public-mode 403 and the
  no-row-on-refusal checks. **Advances:** R1, R2, R3, R4, R7.
- **P5.** Inheritance: infra-lost retry draft and provider-retry input copy
  `coordinatorId`; tests read the stored replacement runs back and find them
  in the worker list. Continue, replicate and rescue dispatches each record
  null without the field and the stated ID with it (6 tests).
  **Advances:** R5.
- **P6.** SDK: client methods in a new client module if `client.ts` lacks
  room; `coordinatorId` on `CreateRunInput` and `RunRow`; tests.
  **Advances:** R2, R6.
- **P7.** CLI: `src/cli/commands/coordinator.ts` (`start|show|list`) and
  `src/cli/commands/runs.ts` (`runs` with `--parent`, `--changed-since`,
  `--project`, `--agent`, `--limit`), `--parent` on `warren run`, one
  registration line each in `main.ts`; usage errors through one helper;
  tests for the ndjson and pretty modes and every misuse case; json-mode
  (`--json`) tests after the #22 rebase, including a usage error and a server
  error as `error` records. **Advances:** R6, R11.
- **P8.** Docs: design record `docs/design/coordinators.md` (including the
  steer-sender section) with its `docs/design/README.md` row; regenerate
  `docs/http-api.md`, `docs/openapi.yaml`, `docs/cli-reference.md`; CHANGELOG
  entry. **Advances:** R7.
- **P9.** Gates: `bun run check:all --bail` once on final inputs; Postgres
  lane for the new tests. **Advances:** R8, R9.
- **P10.** PR: open before boundary review round 1; boundary reviews; when
  #22 merges, rebase, add `JSON_CONTRACT` entries and `--json` tests;
  otherwise park with that blocker. Comment on #23. **Advances:** R10, R11.

## Verification

- Focused `bun test` per step; `bun run lint` and `bun run typecheck` while
  iterating; `bun run check:all --bail` once on the final inputs; the
  Postgres lane via `bun run test:pg` scoped to the new tests (a local
  Postgres, or the CI Postgres job when no local server is available).
- **Final step:** Run full rubric evaluation and produce the completion report.
