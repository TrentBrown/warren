# Spec - tb-warren-steer

**Feature:** `tb-warren-steer`
**Created:** 2026-12-08

## Summary

TrentBrown/warren#28: `POST /runs/:id/steer` and `warren steer` record every
steer as an act of authority (principal, asserted sender, time, run, run and
sender workflows, kind, body, linked question, disposition), deliver
`answer` and `guidance` steers through the existing inbox as attributed
messages, refuse every `scope-change` steer and file a grant request, and
expose the record (`GET /runs/:id/steers`, run events, the coordinator
worker list) for GateReeve's mandate check. The approved design is
`design.md` (decisions D1 to D13, D2a, D3a, D3b, D5a, D6a, D6b in
`interview.md`).

## Definition of Done

The global Definition of Done in the software development workflow applies.
It is `resources/protocol/DEFINITION-OF-DONE.md` in the workflow plugin, and
boundary reviewers receive it with the review packet. Project-specific items:

- `bun run check:all --bail` passes 12/12 on the candidate (AGENTS.md quality
  gates), including `gen:docs:check`, `gen:openapi:check` and the CLI
  reference check inside `lint`.
- SQLite and Postgres migrations are generated with `bun run db:generate`
  and the new Postgres table enables row-level security (`check:rls`).
- No file under `src/ui/` changes.

## Failure model

Handled conditions:
- A steer request from an admitted principal holding `dispatch` (the
  operator token today) to an existing run in state `queued` or `running`,
  on the local, Docker or K8s runtime provider.
- Senders: the operator (optionally naming itself with `fromActor`), or a
  coordinator named by `coordinatorId` that exists and is the run's own
  coordinator.
- Kinds `answer`, `guidance`, `scope-change`, declared or (operator only)
  omitted; an `answer` naming a Warren question that is `open`, belongs to
  this run or to no run, and is not a Warren grant request.
- Up to 500 steers per run; a body of 1 byte to 16 KiB (UTF-8); a
  `workflowId` of 1 to 200 characters.
- A runtime `sendMessage` failure after the record is written.
- Reads of the record by an operator; reads of run events by an operator or
  a public spectator.

Outside the model, the feature detects and refuses with a clear error and
stores nothing:
- Malformed bodies (unknown keys, wrong types, empty or oversized body,
  unknown kind, `questionId` on a non-answer kind, `coordinatorId` with
  `fromActor`, coordinator sender without a kind, explicit null fields): 400.
- Unknown run, coordinator or question: 404.
- A terminal run: 400 (unchanged from today).
- A question that is not open, another run's question, a Warren grant
  request as an answer target, a coordinator that is not the run's
  coordinator, a `workflowId` different from the run's workflow tag, the
  501st steer of a run, or a harness that cannot consume the steer: 409.
- A secret pattern in a scope-change body, refused by the questions inbox
  screen when filing the grant request: 422.

## Acceptance Criteria

- **AC1. Delivered steers are recorded and attributed.** A valid `guidance`
  or `answer` steer returns 200 `{steer, message}`. Exactly one `run_steers`
  record exists with `principal`, `sender` (`verification: "asserted"`),
  `kind`, `kindSource`, `body`, `questionId`, `workflowId`,
  `runCoordinatorId`, `runWorkflowId`, `priority`, `disposition:
  "delivered"`, `messageId` and `sentAt`. The message passed to
  `RuntimeProvider.sendMessage` starts with the attribution header line
  (steer ID, kind, `(undeclared)` for a defaulted kind, sender with
  `(asserted)`, ISO time, `re: question <id>` for an answer), then the rule
  line, then the body; its `fromActor` is `coordinator:<id>`, `operator` or
  `operator:<name>`. The console's `{body}`-only request is recorded as an
  operator `guidance` steer with `kindSource: "default"`.
- **AC2. Refusals store nothing.** Each refusal in the failure model returns
  its status code with the error envelope and leaves no `run_steers` row, no
  inbox message, no question and no steer event.
- **AC3. Scope changes are refused and become grant requests.** A
  `scope-change` steer returns 200 `{steer, grantRequest}` with
  `steer.disposition: "refused"`; `sendMessage` is not called. A Warren
  question exists with `externalKey` `warren-steer:<steerId>`, the run's ID
  and project, title `Scope change requested for run <runId>`, a body stating
  the asserted sender, run, agent, workflows, steer ID and the requested
  change verbatim, and options `grant` and `decline`. The record's
  `grantQuestionId` names it, and a `steer.refused` event is appended. That
  question is refused (409) as the target of a later `answer` steer.
- **AC4. A failed delivery stays on the record.** When `sendMessage` throws
  after the record is written, the record's disposition is `failed`, a
  `steer.failed` event is appended, and the original error is returned with
  its usual status.
- **AC5. The record is readable and workflows are tagged.**
  `GET /runs/:id/steers` (`readOperator`) returns `{steers}` oldest first
  (404 for an unknown run). `POST /runs` accepts an optional `workflowId`
  stored as `runs.workflow_id`, shown on operator run rows, omitted from the
  public projection, and copied by the infra-lost and provider retries; a
  steer record copies it into `runWorkflowId`.
- **AC6. Steers appear in events and the coordinator feed.** `steer.sent`
  keeps `messageId`, `priority`, `fromActor`, `body` and adds `steerId`,
  `kind`, `sender`, `questionId`, `workflowId`; `steer.refused` and
  `steer.failed` carry the fields in the design. For a public spectator,
  `steer.refused` and `steer.failed` are dropped and `steer.sent` omits
  `sender`, `fromActor`, `questionId` and `workflowId`. `GET /coordinators/:id/runs`
  workers carry `steers` (compact summaries, oldest first); after a new steer
  to a worker, a `changedSince` read with the previous cursor lists that
  worker with every one of its steers.
- **AC7. The CLI follows the #22 contract.** `warren steer <run-id>
  <message>` (`-` reads stdin) with `--kind`, `--parent`, `--question`,
  `--workflow`, `--priority`, `--from` sends the steer: exit 0 and one
  `result` record (`--json`) when delivered; exit 1 and one `result` record
  when refused as a scope change; exit 2 and an `error` record, with no
  request sent, for `--parent` without `--kind`, an unknown `--kind` or
  `--priority`, or `--from` with `--parent`. Server refusals print one
  `error` record with the server's code. `warren steers <run-id>` prints the
  record list. `warren runs --parent <id>` prints each worker's `steers` (in
  the JSON body) and a steer-count column (pretty output). `warren run
  --workflow <id>` tags the dispatch. The three
  commands have `json-contract-table.ts` entries, and `docs/cli-reference.md`
  and the `prime` goldens are regenerated.
- **AC8. Contracts, docs, storage and follow-up.** `docs/http-api.md`,
  `docs/openapi.yaml` and `docs/cli-reference.md` are regenerated and
  describe the new fields and routes; `docs/design/steering-authority.md`
  is added and indexed in `docs/design/README.md`; `docs/design/coordinators.md`
  §4 points to it. A self-contained migration pair adds `run_steers` and
  `runs.workflow_id` in SQLite and Postgres, with RLS enabled on the Postgres
  table, and the drift test covers the new table. A follow-up issue in
  TrentBrown/gatereeve asks for the mandate check over `GET /runs/:id/steers`
  and for governed dispatch to pass `workflowId`.

## Rubric

A row that can only be checked after merge (release, deployment or live
acceptance) starts its criterion with `After merge:`. Boundary reviews leave
such rows out.

| # | Criterion | Pass | Fail | Evidence |
|---|-----------|------|------|----------|
| R1 | AC1 delivered steers recorded and attributed | Domain and handler tests assert the full record, the 200 body, the composed message (header, `(undeclared)`, `(asserted)`, rule line, body) and `fromActor` for an operator, a named operator, a coordinator and a `{body}`-only request | A listed field, line or case is untested or differs | `src/steers/*.test.ts`, handler route tests, verification receipt |
| R2 | AC2 refusals store nothing | Tests cover each failure-model refusal with its status and assert zero steer rows, inbox sends, questions and steer events afterwards | A failure-model refusal case is missing or leaves a write | Domain and route tests, verification receipt |
| R3 | AC3 scope change refused and filed | A test asserts the 200 body, no `sendMessage` call, the grant question's key, run, project, title, body content and options, the `grantQuestionId`, the `steer.refused` event, and the 409 for an answer targeting it | An assertion missing, or the scope change reaches `sendMessage` | Domain tests, verification receipt |
| R4 | AC4 failed delivery recorded | A test with a throwing provider asserts disposition `failed`, a `steer.failed` event and the propagated error | The record is missing, delivered, or not `failed`; `steer.failed` is missing; or the error is swallowed | Domain test, verification receipt |
| R5 | AC5 list route and workflow tag | Tests cover `GET /runs/:id/steers` (order, 404, operator-only), `POST /runs` `workflowId` (stored, 400 on null or oversize, public projection omits it), retry copying, and `runWorkflowId` on the record, on SQLite and Postgres repo suites | A case missing or failing | Route, dispatch, retry and repo tests; `bun run test:pg` receipt |
| R6 | AC6 events and coordinator feed | Tests assert the event payload keys, the public projection of each steer kind (`steer.sent` without `sender`, `fromActor`, `questionId` and `workflowId`), that `warren tail` prints steer events as event records and that the run's event stream carries them, and a `changedSince` read listing a newly steered worker with every steer | An assertion missing or failing | Projection, coordinator service and route tests |
| R7 | AC7 CLI contract | CLI tests cover each exit code, the `--json` records, usage errors without a request, stdin `-`, `warren steers`, `warren run --workflow`, and the steers in `warren runs --parent` output (JSON body and the steer-count column); the conformance suite includes the new commands; the generated reference and prime goldens match | A case missing, or a generated check fails | `src/cli/commands/steer*.test.ts`, `json-conformance.test.ts`, `check:all` receipt |
| R8 | AC8 contracts, docs, migrations and follow-up | `gen:docs:check`, `gen:openapi:check`, the CLI reference check, `check:rls`, `check:design-docs` and the drift test pass; the migrations add exactly the new table, column and indexes; the gatereeve issue exists and is linked from the PR | A check fails, the migration touches unrelated schema, or the issue is missing | `check:all` receipt, migration diff, issue URL |
| R9 | Scope and existing behavior | The existing steer tests still pass unchanged in intent, no `src/ui/` file changes, and the harness steering capability rules are unchanged | A UI file changes, or a capability rule changes | Diff, verification receipt |

## Changes

Append spec amendments here. Do not remove or weaken original criteria.

### 2026-12-08: R9 evidence for the K8s-only steer scenario (agent amendment, in mandate)

Boundary review round 3 found that R9 ("the existing steer tests still pass
unchanged in intent") could not be concluded for acceptance scenario 38
(`scripts/acceptance/scenarios/38-k8s-steer-delivery.ts`). That scenario
attaches to an external warren booted with `WARREN_RUNTIME=k8s` and is
skipped on every machine and CI job without one. It must change with the
steer contract, because it asserts the delivered body and `fromActor`.

For R9, an existing acceptance scenario that runs only against an external
Kubernetes target is evidenced by:

- its Warren-side equivalent on the candidate tree
  (`src/steers/k8s-delivery.test.ts`, the K8s `run_inbox` send and in-pod
  poll path with the scenario's assertions), inside a passing Verification
  receipt;
- every other changed steer scenario having a live receipt (scenario 07);
- the live run listed in the PR as pending manual verification with exact
  steps, per Definition of Done item 8.

The original R9 criterion is unchanged. This entry defines how its evidence
is met for a scenario that cannot run in the development or CI environment.

The ninth rubric row fails if any of these holds: the Warren-side equivalent test fails, a
changed steer scenario with a live receipt fails, the PR does not list the
live scenario-38 run as pending manual verification, or a later live run of
scenario 38 against a K8s target fails. In that last case the row is
reported as failed, never as passing.

### 2026-12-08: spec review findings on the amendment (agent amendment, in mandate)

The spec review of the R9 amendment found two spec gaps. The code already
behaves the way these additions describe.

- The sixth criterion and its rubric row now name `fromActor` among the `steer.sent` fields a spectator
  never sees, because a coordinator's `fromActor` is `coordinator:<id>`.
- The seventh criterion and its rubric row now require that `warren runs --parent` show each worker's
  steers: the `steers` array in the JSON body, and a steer-count column in
  the pretty output.

Both additions only strengthen the criteria.

### 2026-12-08: fail conditions and tail evidence (agent amendment, in mandate)

- The fourth rubric row's fail condition now also covers a missing
  `steer.failed` event and a record that does not end up `failed`.
- The sixth rubric row now requires evidence that `warren tail` prints steer
  events, as event records, from the run's event stream. The tests are
  `src/cli/commands/tail.json.test.ts` and
  `src/server/handlers/steers.routes.test.ts`.
