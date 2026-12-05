# Plan - tb-park-handback-channel (Warren questions inbox)

**Feature:** `tb-park-handback-channel`
**Spec:** [`spec.md`](spec.md)
**Design:** [`design.md`](design.md)
**Interview:** [`interview.md`](interview.md)
**Created:** 2026-12-04

## Inputs

- `spec.md` controls scope and the rubric.
- `design.md` gives the table, route, console and docs shape.
- `scratchpad.md` W1-W12 record the agent decisions.

## Strategy

One FEATURE PR, built bottom-up so each layer is tested before the next one
uses it.

| Step | Work | Files |
|---|---|---|
| P1 | Wire vocabulary: `QUESTION_STATES`, `QUESTION_WITHDRAWN_BY`, the wire `Question*` types, the `question` stem in `check-wire-types`, the `question` ID prefix | `src/core/wire-question.ts`, `src/core/wire.ts`, `src/core/ids.ts`, `scripts/check-wire-types.ts` |
| P2 | Schema and migrations for both dialects, with RLS; drift test; repo; `repos.questions` | `src/db/schema/{columns,sqlite,postgres}.ts`, `src/db/migrations/**`, `src/db/repos/questions.ts`, `src/db/repos/index.ts`, `src/db/schema/drift.test.ts` |
| P3 | Domain: strict parsing, secret screen, service, errors; 422 and 409 status mapping; layer rule | `src/questions/*`, `src/server/errors.ts`, `scripts/layer-rules.json` |
| P4 | HTTP: six routes, `/questions` API prefix, `capabilities.questions`, the browser-navigation redirect; regenerate the API docs | `src/server/handlers/questions.ts`, `route-table.ts`, `api-paths.ts`, `src/instance/facts.ts`, `src/server/handlers/instance.ts`, `src/server/server.ts`, `docs/http-api.md`, `docs/openapi.yaml` |
| P5 | Console: client API, types, nav entry, list page, question page, `Textarea` primitive, routes; visual manifest and fixture | `src/ui/src/**`, `src/ui/tsconfig.app.json`, `scripts/ui-visual/{pages,fixture-data}.ts` |
| P6 | Docs: design record, README row, PHILOSOPHY amendment | `docs/design/questions-inbox.md`, `docs/design/README.md`, `docs/PHILOSOPHY.md` |
| P7 | Proof on the final head: `check:all`, `bun run test:pg` (Postgres in Docker; the CI Postgres job on the PR head is the fallback, R13), the GateReeve client smoke with the secret-class parity check (R7), and the console run and screenshots (R9-R11): operator and public-mode boots, forced loading and error states by request interception, and a recorded `scrollWidth` check per width and theme | `docs/issues/tb-park-handback-channel/evidence/` |

### Testing

- Domain and repo tests use real `:memory:` SQLite through `openDatabase` and
  `createRepos`. No storage mocks.
- Handler tests boot `startServer` on an ephemeral port with `NO_AUTH`, as the
  analytics-dispatch tests do. Auth tests use the token and public providers.
- The secret-screen tests assemble every sample at run time, so no realistic
  token literal lands in the source.
- UI logic that has branches (age formatting, answer-form validity) lives in
  `.helpers.ts` files with `bun test` coverage. Pages are checked by the
  ui-visual manifest and by the local browser run.

### Risks

- `client.ts` is 17 lines under its frozen size budget. Moving
  `formatPreviewUrl` to its own module frees the lines that the questions API
  needs.
- `src/ui/src/api/types.ts` is at its budget. The question types re-export from a
  new `question-types.ts` instead.
- CI goldens for new pages need the human-labelled `update_goldens` workflow
  (W12).
