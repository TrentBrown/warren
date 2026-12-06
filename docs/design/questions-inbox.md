# Questions inbox

**Kind:** contract
**Design state:** approved
**Delivery:** unscheduled
**Arrived:** 2026-12-04
**Current truth:** `src/core/wire-question.ts` (vocabulary), `src/questions/` (rules, secret screen), `src/db/repos/questions.ts` and `src/db/schema/questions-*.ts` (storage), `src/server/handlers/questions.ts` and `src/server/handlers/question-page.ts` (HTTP), `src/ui/src/pages/questions.tsx` and `src/ui/src/pages/question-detail.tsx` (console)

An external controller can pause its own work and ask the operator a
question. Warren stores the question, shows it in the console, records
the human's answer, and lets the controller read the answer and post
outcomes. Warren interprets none of it. The controller supplies the
options and labels, and Warren treats them as opaque data.

The first producer is GateReeve. A GateReeve goal run that parks posts a
question, and its sweep turns the answer into recorded human authority.
Warren learns nothing about GateReeve: the contract below is generic.

This is the first **ingest surface** in core, under the PHILOSOPHY
section of that name. See "Ingest-surface promotion" in
[corpus-flywheel.md](./corpus-flywheel.md) for the shape it follows.

## 1. Contract

Every route uses the operator token. Reads are `readOperator` and
mutations are `dispatch`. No route is public, and a run-scoped callback
token cannot reach them. `GET /instance` advertises
`capabilities.questions: true` to an operator.

| Route | Result |
|---|---|
| `POST /questions` | 201 `{question}`; 200 with the stored question for a repeat `externalKey` |
| `GET /questions?state=&projectId=` | 200 `{questions}`, oldest first, at most 500 |
| `GET /questions/:id` | 200 `{question}` |
| `POST /questions/:id/answer` | 200 `{question}` |
| `POST /questions/:id/withdraw` | 200 `{question}` |
| `POST /questions/:id/outcome` | 201 `{question}`; 200 for an identical repeat |

The create body is
`{projectId, runId?, externalKey, title, body, options[{id, label, description?, noteRequired?}], recommendedOptionId?, labels?[{id, label}], links[{label, url}]}`.
`projectId` and `runId` are opaque. Warren does not check them against
its projects or runs, so a deleted project or run never deletes an
answer.

A question is `open`, then `answered` or `withdrawn`, exactly once:

- **Answer** `{optionId, note?, labels?}` records
  `answer{optionId, note, labels, revision: 1, answeredAt}`.
- **Withdraw** `{by: "console" | "controller", note?}` records
  `withdrawal{by, note, at}`.
- **Outcome** `{key, body, links}` is append-only and allowed in every
  state. It is idempotent on (question, key). The same key with a
  different body or links is a 409.

Status codes:

- 400: a malformed body (unknown keys, wrong types, limits).
- 404: an unknown question.
- 409: a question that is not open, or an outcome conflict. The open
  check runs before the content checks.
- 422: an unknown option or label, a missing or blank note on a
  `noteRequired` option, or a secret.

A refusal stores nothing.

### 1.1 Secret screen

Notes, outcome keys, bodies and link text are refused (422) when they
match one of seven pattern classes: `private-key`, `aws-access-key`,
`github-token`, `slack-token`, `provider-api-key`, `assigned-secret` and
`bearer-credential`. The error names the class, never the value. The
list matches GateReeve's `secretPatternClass`, so the GateReeve CLI
fallback and the inbox refuse the same notes. A change to either list
must change both.

### 1.2 The console link

Controllers link a human to `<baseUrl>/questions/<id>`. The SPA uses a
hash router, and that path is also the JSON route. A browser that opens
it sends no bearer, so the server answers a credential-less top-level
navigation to exactly that path with `302 Location: /#/questions/<id>`.
The redirect carries no question data. Any request with an
`Authorization` header takes the normal route.

## 2. Storage

Two tables in both dialects: `questions` (one row per question, with the
answer and withdrawal as JSON columns) and `question_outcomes`
(append-only, cascading with its question). A unique index on
`external_key` makes create idempotent. A unique index on
(`question_id`, `key`) makes outcomes idempotent. A state change is one
guarded `UPDATE ... WHERE state = 'open'`, so two racing answers cannot
both win. Both postgres tables enable row-level security.

## 3. Console

"Needs input" (nav index 09, operators only) lists questions oldest
first with their age and project. The state filter shows the answered
and withdrawn history. The question page shows the body as plain text,
the links, the options with the recommended one marked, a note field,
label checkboxes, and Answer and Withdraw while the question is open.
After that it shows the answer or withdrawal record and the outcomes.

## 4. Out of scope

- Named identities. Every answer is the single operator actor.
- Editing, re-answering or deleting a question.
- Notifications from Warren. The controller owns its channels.
- Markdown rendering and pagination past 500 rows.
- Any change to run states.
