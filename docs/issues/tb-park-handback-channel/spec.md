# Spec - tb-park-handback-channel (Warren questions inbox)

**Feature:** `tb-park-handback-channel`
**Run:** `warren-park-inbox-1`
**Created:** 2026-12-04
**Design:** [`design.md`](design.md). Agent decisions W1-W12 are in [`scratchpad.md`](scratchpad.md).
**Upstream contract:** GateReeve spec AC5, R15 and R19 at GateReeve commit
`4e8e2e513984e2d4f897245cf06b67014c8e9c11` (see [`interview.md`](interview.md)).
GateReeve owns that contract. This spec restates it for Warren and adds Warren's
own rows.

## Summary

When this branch is complete, Warren has a generic questions inbox:

- An operator-token client can create a question, read it, answer it, withdraw
  it and append outcomes, exactly as GateReeve AC5 defines.
- `GET /instance` advertises `capabilities.questions: true`.
- The console has a "Needs input" list and a question page that work at phone
  and desktop widths, in light and dark themes.
- Warren stays GateReeve-agnostic. The poster supplies the options and labels,
  and Warren stores and shows opaque data.

## Definition of Done

The global Definition of Done applies. In addition:

- `bun install` then `bun run check:all --bail` is green on the final head.
- `docs/http-api.md` and `docs/openapi.yaml` are regenerated from `ROUTE_TABLE`.
- The design record and the PHILOSOPHY amendment are in the same PR.
- A draft PR to `main` on `TrentBrown/warren` is opened and marked ready. It is
  not merged.

## Failure model

Handled conditions:

- Two clients race to create the same `externalKey`, to answer or withdraw the
  same question, or to post the same outcome key.
- A client sends malformed JSON, unknown keys, oversize fields, unknown option or
  label IDs, a blank required note, or a note that holds a secret.
- A browser loads the GateReeve link `/questions/<id>` with no bearer.
- A `WARREN_AUTH=public` spectator, a caller with no token, or a run-scoped
  callback token calls a questions route.
- A referenced project or run does not exist, or is deleted later.

Out of scope: named user identities (GateReeve S2), notifications from Warren,
editing or deleting a question, a re-answer route, and markdown rendering.

## Acceptance Criteria

- **AC1. Instance capability.** `GET /instance` with the operator token returns
  `capabilities.questions === true`. The public projection is unchanged.
- **AC2. Create.** `POST /questions` takes
  `{projectId, runId?, externalKey, title, body, options[{id,label,description?,noteRequired?}], recommendedOptionId?, labels?[{id,label}], links[{label,url}]}`.
  - It returns 201 `{question:{id, state:"open", ...}}`, where the question
    carries every posted field plus `createdAt`.
  - It is idempotent on `externalKey`. A repeat, or a concurrent duplicate,
    returns 200 with the stored question. No second row is created.
  - It refuses with 400 and stores nothing for a malformed body: unknown keys,
    wrong types, empty or duplicate option IDs, a `recommendedOptionId` that is
    not a declared option, duplicate label IDs, a non-`http(s)` link URL, or a
    breach of the W10 limits.
- **AC3. Read.** `GET /questions?state=&projectId=` returns 200 `{questions:[...]}`.
  The list is oldest first, filtered by the given state and project, with an
  unknown `state` value refused with 400. `GET /questions/:id` returns 200
  `{question}`, or 404 for an unknown ID.
- **AC4. Answer.** `POST /questions/:id/answer` takes `{optionId, note?, labels?[]}`.
  - It returns 200 `{question}` with `state: "answered"` and
    `answer{optionId, note, labels, revision: 1, answeredAt}`.
  - It returns 409 when the question is not open. The state check runs first,
    so a request that is also invalid gets 409, not 422.
  - It returns 422, leaves the question open and stores nothing for: an unknown
    `optionId`; a label ID not declared on the question; a missing or blank note
    on an option with `noteRequired: true`; a note that matches a secret pattern.
  - A secret 422 names the pattern class and never the matched value.
- **AC5. Secret screen.** The pattern classes are `private-key`,
  `aws-access-key` (`AKIA`/`ASIA`), `github-token` (`ghp_`, `gho_`, `ghu_`,
  `ghs_`, `ghr_`, `github_pat_`), `slack-token` (`xox[abprs]-`),
  `provider-api-key` (`sk-`), `assigned-secret` and `bearer-credential`
  (`Bearer <credential>`). They match GateReeve's `secretPatternClass` (W4).
- **AC6. Withdraw.** `POST /questions/:id/withdraw` takes
  `{by: "console"|"controller", note?}`. It returns 200 `{question}` with
  `state: "withdrawn"` and `withdrawal{by, note, at}`. It returns 409 when the
  question is not open, 400 for an unknown `by`, and 422 (stores nothing) for a
  secret-pattern note.
- **AC7. Outcome.** `POST /questions/:id/outcome` takes `{key, body, links[]}`.
  - It is append-only and accepted in every state.
  - It returns 201 `{question}`, whose `outcomes[]` ends with
    `{key, body, links, createdAt}`.
  - A repeat with the same key, body and links returns 200 and adds nothing. The
    same key with a different body or links returns 409.
  - A secret pattern in the key, body, link label or link URL returns 422 and
    stores nothing.
- **AC8. Response shape.** Every question body carries `id`, `projectId`,
  `runId` (or `null`), `externalKey`, `title`, `body`, `options`,
  `recommendedOptionId` (or `null`), `labels`, `links`, `state`, `answer` (or
  `null`), `withdrawal` (or `null`), `outcomes`, `createdAt` and `updatedAt`.
  Create, get, answer, withdraw and outcome wrap it as `{question}`. List wraps
  it as `{questions}`.
- **AC9. Authorization.** Reads use `readOperator` and mutations use `dispatch`.
  No questions route is `readPublic` or `anonymous`. With no token a route
  returns 401, except the AC10 browser navigation, which gets only the redirect.
  A public spectator gets 403. A run-scoped token cannot reach the routes.
- **AC10. Console link.** A browser navigation (no `Authorization`, and
  `Sec-Fetch-Mode: navigate` or `Accept` naming `text/html`) to
  `GET /questions/<id>` gets `302 Location: /#/questions/<id>` and no question
  data. The same path with a bearer returns the JSON question.
- **AC11. Run states unchanged.** `RUN_STATES` is unchanged, and no `paused`
  state, column or route is added.
- **AC12. Console list.** A "Needs input" nav entry, for `readOperator` callers
  only, opens `/questions`. The page lists open questions oldest first with their
  ages and projects. A state filter shows answered, withdrawn or all questions
  instead. It has loading, empty and error states.
- **AC13. Console question page.** `/questions/:id` shows:
  - the title, state and age;
  - the body as plain text, and the links;
  - the options, with the recommended one marked;
  - a note field, required for `noteRequired` options;
  - label checkboxes;
  - Answer and Withdraw buttons while the question is open;
  - the answer or withdrawal record and the outcomes after that.

  Answer and Withdraw call the AC4 and AC6 routes (Withdraw with
  `by: "console"`) and refresh the page. A 409 or 422 shows the server message
  and keeps the draft. It has loading, not-found and error states.
- **AC14. Responsive and themed.** Both pages work at 390-393 px and at 1440 px,
  in light and dark themes, with no horizontal page overflow. They use only
  `components/ui/` primitives and tokens, with no Tailwind arbitrary values in
  new files.
- **AC15. Storage.** Both dialects have the two tables through drizzle-generated
  migrations. The postgres migration enables row-level security on both tables.
  The drift test covers both tables. Repos are tested against real `:memory:`
  SQLite.
- **AC16. Docs.** `docs/design/questions-inbox.md` has controlled metadata and a
  README catalog row. `docs/PHILOSOPHY.md` gains the ingest-surface amendment.
  The generated API docs are current.

## Rubric

| # | Criterion | Pass | Fail | Evidence |
|---|-----------|------|------|----------|
| R1 | Capability and create (AC1, AC2, AC8) | Handler tests show `capabilities.questions === true` for the operator, and the public `/instance` projection has no `capabilities` key. Create returns 201 with every AC8 field, and the stored values equal the posted ones. The 201 body has an `id` matching `^qst_[0-9a-z]{12}$`, `state: "open"`, `answer: null`, `withdrawal: null` and `outcomes: []`, and `runId: null`, `labels: []` and `recommendedOptionId: null` when those were omitted. A create whose `projectId` and `runId` name no registered project or run returns 201 (W2). A repeat and a concurrent duplicate `externalKey` return 200 with the same ID and leave one row. A repeat with a different body, sent after the question is answered, returns 200 with the stored, unchanged question. A body that is not valid JSON returns 400 on each of the four POST routes. Each AC2 malformed case returns 400 and stores nothing: an unknown key, a wrong type, empty options, an option with an empty `id`, an option ID and a label ID that break the W10 ID pattern, a `projectId` and a `runId` that each contain a control character, an `externalKey` with a control character, duplicate option IDs, an undeclared `recommendedOptionId`, duplicate label IDs, a non-`http(s)` link URL, and one breach of each W10 create limit (`externalKey`, `projectId`, `runId`, `title`, `body`, option count, option label, option description, label count, link count, link label, link URL). | One of the pass conditions is unmet | `src/server/handlers/questions*.test.ts`, `src/questions/*.test.ts` |
| R2 | Reads (AC3, AC8) | List with no filter returns every state. Each of `state=open`, `state=answered` and `state=withdrawn`, and a `projectId` filter, returns only the matching questions. The list orders oldest first, returns at most 500 rows, and refuses an unknown state with 400. Get returns 404 for an unknown ID. For an open, an answered and a withdrawn question with outcomes, get and list return every AC8 field, including the stored `answer`, `withdrawal` and `outcomes`. | One of the pass conditions is unmet | handler tests |
| R3 | Answer rules (AC4, AC8) | Tests cover a valid answer whose response carries every AC8 field and whose `answer` equals the posted `optionId`, `note` and `labels`, with `revision: 1` and an ISO `answeredAt`, 409 on an answered and on a withdrawn question (after which a GET shows the stored `answer` and `withdrawal` unchanged), 409 for an invalid answer to an answered question, 404 for an unknown question, and 422 for an unknown option, an unknown label, a missing note, a blank note and a secret note. After each 422, a GET shows the question open with `answer: null`. An answer body with an unknown key, a non-string `optionId`, a non-string `note`, a non-array `labels`, a non-string label, duplicate labels, or a note over 8 KiB returns 400 and stores nothing. Two concurrent answers to one open question (and an answer racing a withdrawal) produce exactly one 200 and one 409, and the stored state matches the winner. | One of the pass conditions is unmet | handler tests |
| R4 | Secret screen (AC5) | A table test gives each of the seven classes a runtime-assembled sample that the class matches, and also one sample for every listed variant: `ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_` and `github_pat_`; `AKIA` and `ASIA`; `xoxa-`, `xoxb-`, `xoxp-`, `xoxr-` and `xoxs-`; `sk-` and `sk-ant-`; an RSA and an unlabelled private-key block. The 422 message names the class and does not contain the sample, in the unit test and in the answer, withdraw and outcome route responses. A benign note passes. No realistic token literal is in the source. | One of the pass conditions is unmet | `src/questions/secrets.test.ts`, `src/server/handlers/questions*.test.ts` |
| R5 | Withdraw and outcome (AC6, AC7, AC8) | The withdraw and outcome responses carry every AC8 field. Withdraw records `by`, `note` and `at` for both `by: "console"` and `by: "controller"`, returns 404 for an unknown question, returns 400 (storing nothing) for an unknown `by`, an unknown key, a non-string `note` or a note over 8 KiB, returns 409 on an answered and on a withdrawn question (the stored state unchanged after it), and returns 422 for a secret note with the question still open and `withdrawal: null` on a following GET. Two concurrent withdrawals produce exactly one 200 and one 409. Outcome returns 201 in all three states, with the new outcome last in `outcomes[]`, and 404 for an unknown question. An identical repeat returns 200 and adds nothing. The same key with a changed body, or with the same body and changed links, returns 409, and a GET after it shows the outcomes unchanged. A secret pattern in the key, the body, a link label or a link URL each returns 422 and stores nothing. An unknown outcome field, a missing `links` array, a non-`http(s)` link URL, an empty or oversize key, an oversize body, and one breach of each W10 link limit (more than 20 links, an empty or oversize link label, a link URL over 2,000 characters) each return 400 and store nothing. A new key on a question that already has 100 outcomes returns 409 and adds nothing. Two or more concurrent posts of the same key and body give one 201 and 200 for the rest, and leave exactly one stored outcome. Concurrent posts of one key with different bodies, or with different links, give exactly one 201 and 409 for the others, and the stored outcome equals the 201 request. | One of the pass conditions is unmet | handler tests |
| R6 | Authorization and console link (AC9, AC10) | `ROUTE_TABLE` declares `readOperator` for both GETs and `dispatch` for the four POSTs. For each of the six routes, tests show 401 with no token under token auth (for a request that is not an AC10 browser navigation), 403 for a no-token spectator under `WARREN_AUTH=public`, and 403 for a run-scoped callback token. The navigation redirect returns 302 to `/#/questions/<id>` with an empty body, once for `Sec-Fetch-Mode: navigate` and once for an `Accept` header naming `text/html`. A no-bearer request that is not a navigation gets 401. A bearer request that also carries `Sec-Fetch-Mode: navigate` and `Accept: text/html` gets 200 JSON. A no-bearer navigation to `/questions/<id>/answer`, to a path whose ID breaks the ID pattern, or with the POST method gets no 302. | One of the pass conditions is unmet | route-table and server tests |
| R7 | GateReeve client compatibility (AC1-AC8) | GateReeve's own `warrenQuestionsClient` from the pinned GateReeve commit runs against a local Warren server from this branch on `:memory:` SQLite. It covers `available`, create with a repeat, list, get, answer with 409 and 422 (followed by a GET), withdraw, outcome, and `pageUrl` reaching the SPA through the redirect. The same run applies GateReeve's `secretPatternClass` and Warren's screen to every R4 sample and to benign notes, and the classes are equal. | One of the pass conditions is unmet, including a contract mismatch | `evidence/contract-smoke.txt`, with the Warren commit |
| R8 | Storage (AC11, AC15) | Generated sqlite and postgres migrations add both tables. `check-rls` passes with RLS on both postgres tables. The drift test lists both. Repo tests use real `:memory:` SQLite. `RUN_STATES` is unchanged, and no `paused` value appears in `RUN_STATES`, the schema or `ROUTE_TABLE`. | One of the pass conditions is unmet | migrations, `drift.test.ts`, repo tests, `check:all` log |
| R9 | Console list (AC12) | The nav shows "Needs input" to an operator and not to a spectator. The list shows open questions oldest first with ages and projects, showing the registered project's git URL (with an `https://github.com/` prefix and `.git` suffix trimmed) and the raw ID otherwise. The state filter shows answered, withdrawn and all questions. Loading, empty and error states render. | One of the pass conditions is unmet | UI unit tests, a public-mode browser check of the nav, and screenshots (loading and error forced by request interception) |
| R10 | Console question page (AC13) | The page shows every AC13 element. An answer and a withdrawal made through the console against a local server change the state through the AC4 and AC6 routes, and the withdrawal records `by: "console"`. After each, the page shows the answer or withdrawal record without a manual reload, and Answer and Withdraw are absent. A body that contains `<b>x</b>` renders as literal text. A 422 response and a 409 response each render the server message and keep the chosen option, note and labels. Loading, not-found and error states render. | One of the pass conditions is unmet | browser-automation run and screenshots in `evidence/` |
| R11 | Responsive and themed (AC14) | Screenshots at 390 px and 1440 px in light and dark show both pages. At each width and theme, `document.documentElement.scrollWidth <= clientWidth` holds and is recorded in `evidence/`. `PAGES` lists both routes, and `pages.test.ts` passes. New UI files pass the raw-element and arbitrary-value guards. | One of the pass conditions is unmet | `evidence/*.png`, `lint` log |
| R12 | Docs (AC16) | `gen:docs:check` and `gen:openapi:check` pass. `check:design-docs` passes with the new record and its README row. PHILOSOPHY has the amendment and `check-prose` passes. | One of the pass conditions is unmet | `check:all` log |
| R13 | Quality gate | `bun run check:all --bail` is green on the final head. A Postgres run of the suite passes on the final head: `bun run test:pg` locally, or the CI Postgres job reported successful on the PR head commit. The design record and the PHILOSOPHY amendment are in the PR diff. The PR to `main` is ready for review and not merged. | One of the pass conditions is unmet | `check:all` log, CI checks |

## Changes

Append spec amendments here. Do not remove or weaken original criteria.
