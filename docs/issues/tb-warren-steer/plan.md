# Plan - tb-warren-steer

**Feature:** `tb-warren-steer`
**Spec:** [`spec.md`](spec.md)
**Design:** [`design.md`](design.md)
**Interview:** [`interview.md`](interview.md)
**Created:** 2026-12-08

## Inputs

- `spec.md` controls scope, required behavior, and rubric mapping.
- `design.md` supplies the chosen architecture, constraints, and boundaries.
- `interview.md` supplies supporting examples, rationale, references, and edge cases.

## Strategy

Follow the #23 coordinator pattern (commit fb379179): wire vocabulary in a
sibling `src/core/` module, storage in `src/db/schema/*-sqlite.ts` /
`*-postgres.ts` plus a repo, one domain module that owns every rule, a thin
handler, an SDK module, CLI commands through `remote-command.ts`, and
OpenAPI post-processing in a `scripts/openapi-*.ts` fragment. The existing
`src/runs/steer.ts` keeps its provider seam and capability gate; the new
domain module `src/steers/` wraps it so there is still one steer
implementation. New files stay under the 500-line budget. One migration pair
per dialect, generated with `bun run db:generate`, holds every schema change
so a rebase on #27 regenerates one pair.

Order: storage and vocabulary first, then the domain with its tests on both
dialects, then HTTP, events and the coordinator feed, then SDK and CLI, then
generated docs, then the gatereeve follow-up issue. Focused tests while
iterating; `check:all --bail` (pre-commit hook) on each commit;
`bun run test:pg` once on the final inputs.

## Steps

- **P1. Vocabulary and storage.** `src/core/wire-steer.ts` (kinds, kind
  sources, dispositions, sender, record and summary views, limits);
  `run_steers` table and `runs.workflow_id` column in both dialects
  (`steers-sqlite.ts`, `steers-postgres.ts`, `columns.ts` names, drift test);
  `src/db/repos/steers.ts` (insert, update disposition/message, list by run,
  count by run, summaries for a set of runs); `steer` ID prefix `stc`;
  migrations with RLS. **Advances:** R5, R8.
- **P2. Domain.** `src/steers/` parse (body shape, limits, null and
  combination rules), resolve (run, coordinator, question, workflow,
  limit), compose (header and rule line, `fromActor`), and `sendSteer`
  (deliver through `steerRun`'s provider path, refuse scope change with a
  grant question through `createQuestion`, record failure) plus
  `listRunSteers`. `steerRun` keeps the capability and sandbox checks and
  gains the attributed body. Tests on SQLite and the Postgres repo suite.
  **Advances:** R1, R2, R3, R4, R9.
- **P3. HTTP, events and projection.** `POST /runs/:id/steer` handler on the
  domain; `GET /runs/:id/steers` route (`readOperator`); `steer.sent`,
  `steer.refused`, `steer.failed` payloads; public projection drops and
  strips; `POST /runs` `workflowId` through dispatch, run rows, the public
  run projection and both retries; error classes and status mapping.
  **Advances:** R1, R2, R5, R6.
- **P4. Coordinator feed.** Worker summaries gain `steers`; fingerprint adds
  the steer count; service and route tests including a two-steer poll.
  **Advances:** R6.
- **P5. SDK and CLI.** `src/client/steers.ts` (`steer` fields, `listSteers`)
  with `client.steer` delegating; `warren steer`, `warren steers`,
  `warren run --workflow`; JSON contract entries; conformance and command
  tests; regenerate `prime` goldens and `docs/cli-reference.md`.
  **Advances:** R7.
- **P6. Docs and contracts.** `bun run gen:docs`, `bun run gen:openapi`
  (with an `openapi-steers.ts` fragment for bodies and envelopes),
  `docs/design/steering-authority.md` and its README row, the coordinators
  record §4, CHANGELOG entry. **Advances:** R8.
- **P7. Follow-up.** File the TrentBrown/gatereeve issue (mandate check over
  `GET /runs/:id/steers`; governed dispatch passes `workflowId`) and link it
  from the PR. **Advances:** R8.

- **P8. R9 evidence for the changed steer acceptance scenarios.** Update
  scenarios 07 and 38 to the attributed contract. Run scenario 07 live as a
  Verification check. Cover scenario 38's Warren-side path with
  `src/steers/k8s-delivery.test.ts`, and list its live K8s run in the PR as
  pending manual verification (spec Changes, 2026-12-08). **Advances:** R9.

## Verification

- Focused `bun test` per touched area while iterating; `bun run lint` and
  `bun run typecheck` before each commit.
- `bun run check:all --bail` through the pre-commit hook on each commit.
- `bun run test:pg` on the final inputs (Postgres repo and migration paths).
- **Final step:** Run full rubric evaluation and produce the completion report.
