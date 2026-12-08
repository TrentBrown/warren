# Design - tb-warren-steer

**Status:** draft

Feature: TrentBrown/warren#28, `warren steer` with recorded authority. Part
of TrentBrown/warren#21 ("Steering as recorded authority"). Interview record:
`interview.md` (D1 to D13 with D2a, D3a and D6a added after the first
planning review; all answered by the agent in a goal run).

## Problem

A coordinator, a human operator or GateReeve can steer a Warren run today
with `POST /runs/:id/steer`, but the steer is close to untracked chat. The
sender is a free-text `fromActor` nobody checks. Nothing says whether the
message answers a question, gives guidance, or changes the scope. Nothing
links an answer to the question it answers. A scope change is delivered like
any other message, so it is applied silently. There is no `warren steer`
command, and a coordinator polling `warren runs --parent --changed-since`
never learns that a worker was steered.

## Intent

Every steer becomes a recorded act of authority:

- **who** sent it: a coordinator ID from #23, or the human operator;
- **when**, to which run, and for which workflow;
- **what kind** it is: `answer` (linked to the question or park it answers),
  `guidance` (inside the mandate), or `scope-change` (refused, turned into a
  grant request, never applied silently).

The workload sees the attribution in the message it receives. GateReeve can
read the record and check it against its mandate. The CLI drives all of it
with the #22 `--json` contract.

## Chosen shape

### Record (`run_steers`, D1)

One row per accepted steer request, in SQLite and Postgres (RLS on), from a
self-contained migration:

| Field | Meaning |
|---|---|
| `id` | `stc_` plus 12 base32 characters |
| `runId` | The steered run |
| `sentAt` | ISO 8601, server clock |
| `principal` | The authenticated actor kind Warren verified (`operator` today) |
| `sender` | `{kind: "coordinator", coordinatorId, label, verification: "asserted"}` or `{kind: "operator", name, verification: "asserted"}`: who the principal says sent it; never proven under one operator token (D2a) |
| `kind` | `answer`, `guidance` or `scope-change` |
| `kindSource` | `declared` or `default` (D3a) |
| `runCoordinatorId` | The run's own coordinator tag at send time, or null for an untagged run (D6a) |
| `runWorkflowId` | The run's dispatch-time workflow tag (`runs.workflow_id`), or null for a run dispatched without one (D6b) |
| `body` | The sender's text, as given |
| `questionId` | The question an `answer` answers; else null |
| `workflowId` | The controller's own workflow ID (for example GateReeve's), or null when the sender names none (D6a) |
| `priority` | Inbox priority (`normal` default) |
| `disposition` | `delivered`, `refused` or `failed` |
| `messageId` | The inbox message ID for a delivered steer |
| `grantQuestionId` | The grant request filed for a refused scope change |

At most 500 steers per run; the next is 409 `run_steer_limit`, so the list
never truncates.

### `POST /runs/:id/steer` (policy `dispatch`)

Body: `{body, kind?, coordinatorId?, fromActor?, questionId?, workflowId?,
priority?}`. Unknown keys are 400.

1. Validate shape (400): non-empty body (at most 16 KiB), known kind
   (default `guidance` for an operator sender only; a coordinator sender must
   state it, D3a), `questionId` required for `answer` and refused otherwise,
   `coordinatorId` and `fromActor` not both (D2), `workflowId` at most 200
   characters.
2. Resolve: run (404), coordinator via `requireCoordinator` (404), question
   via the questions repo (404; for `answer`: not `open`, another run's
   question, or a Warren grant request 409, D4). A coordinator sender must be the run's own coordinator (409
   `steer_not_coordinator_worker`, D6a). A steer `workflowId` must equal
   the run's workflow tag when the run has one (409
   `steer_workflow_mismatch`, D6b). Terminal run is 400 as today.
   Steer limit 409.
3. `answer` and `guidance`: harness capability and sandbox checks as today
   (409 / 400). Insert the record (`delivered`), compose the attributed
   message (D7), send it with `RuntimeProvider.sendMessage`, store the
   message ID, append `steer.sent`. If the send throws, mark the record
   `failed`, append `steer.failed`, and return the original error (D8).
4. `scope-change`: always refused; deliver nothing. File the grant request question
   (`externalKey` `warren-steer:<steerId>`, options `grant` / `decline`;
   the title names the run, and the body states the asserted sender, run,
   agent, project, workflows, steer ID and the requested change verbatim, D5),
   insert the record (`refused`, `grantQuestionId`), append `steer.refused`
   (D5).

Response 200: `{steer, message?, grantRequest?}`. `message` is the inbox
message for a delivered steer; `grantRequest` is the question for a refused
scope change. Steps 1 and 2 store nothing on refusal.

### Run workflow tag (D6b)

`POST /runs` accepts an optional `workflowId` (opaque, at most 200
characters; explicit null is 400), stored as `runs.workflow_id` in the same
migration, shown to operators on run rows and omitted from the public
projection. `warren run --workflow <id>` sets it. The infra-lost and provider
retries copy it, as they copy `coordinatorId`.

### `GET /runs/:id/steers` (policy `readOperator`, D9)

`{steers}`, oldest first. 404 for an unknown run.

### Workload attribution (D7)

The delivered body is one header line, one fixed rule line, then the
sender's text:

```
[steer stc_… · kind: answer · from: coordinator crd_… "label" (asserted) · sent: 2026-12-07T10:00:00.000Z · re: question qst_…]
Rule: this steer is answer; it must stay inside your mandate. If following it would change your scope, do not apply it: ask for a grant (or park) instead.
<body>
```

A defaulted kind reads `kind: guidance (undeclared)`. The rule line puts the
scope refusal where the mandate lives: the governed workload (a GateReeve
goal run) refuses work outside its fixed mandate and parks on a needed
change, so a mislabeled scope change reaches it marked as unauthorized for
scope (D3b).

The inbox `fromActor` is the verified sender (`coordinator:crd_…`,
`operator` or `operator:<name>`). The adapters, inbox stores, spawn folding
and console panel are unchanged.

### Events and coordinators (D10, D11)

- `steer.sent` keeps its existing keys (`messageId`, `priority`,
  `fromActor`, `body`) and adds `steerId`, `kind`, `sender`, `questionId`,
  `workflowId`. New `steer.refused` (`steerId`, `kind`, `sender`, `body`,
  `workflowId`, `grantQuestionId`) and `steer.failed` (`steerId`, `kind`,
  `sender`, `error`). All on the `system` stream, so `warren tail` shows them.
- Public projection: `steer.refused` and `steer.failed` are internal;
  `steer.sent` drops `sender`, `questionId` and `workflowId` for spectators.
- `GET /coordinators/:id/runs` workers gain `steers`, the run's compact
  steer summaries `{id, kind, disposition, sentAt, senderKind,
  coordinatorId}`, oldest first. The fingerprint adds the steer count, so a
  new steer lists the worker under `changedSince` with every steer it has;
  the coordinator deduplicates by steer ID (D10).

### CLI

- `warren steer <run-id> <message>` with `--kind answer|guidance|scope-change`
  (no default: without `--kind` the CLI sends no kind, so an operator steer
  is recorded `kindSource: default`; `--parent` without `--kind` is a usage
  error, exit 2, matching the API rule), `--parent <crd_…>` (sender), `--question <qst_…>`,
  `--workflow <id>`, `--priority`, `--from <name>` (operator display name).
  `-` as the message reads stdin. Exit 0 when delivered; exit 1 with the
  result record when refused (scope change).
- `warren steers <run-id>` lists the records.
- Both are `warren.cli/v1` entries in `src/cli/json-contract-table.ts`;
  `prime` and the CLI reference are regenerated.

### SDK, docs, follow-ups

- SDK: `steer()` gains the new fields and typed response; `listSteers()`.
- Wire vocabulary in a new `src/core/wire-steer.ts` (kinds, dispositions,
  sender, record view), re-exported where the coordinator vocabulary is.
- Design record `docs/design/steering-authority.md`; regenerate
  `docs/http-api.md`, `docs/openapi.yaml`, `docs/cli-reference.md`; update
  `docs/design/coordinators.md` §4 and the questions-inbox record.
- Follow-up issue in TrentBrown/gatereeve: check steers against the mandate.

### What Warren guarantees, and what GateReeve checks

Warren guarantees the record: which principal authenticated, which sender
that principal asserted (every sender is an assertion under one operator
token; a coordinator sender is existence-checked),
which run and workflows, which declared or defaulted kind, the exact body,
the linked open question, and the disposition. Warren refuses a declared
scope change and files a grant request. It never delivers a scope change:
the answered grant is the human's authority for the controller to
re-dispatch with the new scope or amend its own mandate (D5a), because Warren
cannot tell a human's answer from a coordinator's under one operator token.
Warren does not judge whether a
`guidance` or `answer` body stays inside a mandate it does not hold; the
workload's governance refuses a scope change inside any delivered steer,
which the rule line states explicitly (D3b), and the GateReeve follow-up
check audits the record (body, kind and `kindSource`) against the mandate
(D3a).

## Alternatives considered

- Extend only the `steer.sent` payload (no table): no index by question or
  sender, and a refused scope change would live only in telemetry (D1).
- Attribution as structured fields in every provider's inbox store: three
  providers and two adapters change for a header a line of text carries (D7).
- Refuse a scope change with 409 and store nothing: loses the record the
  issue requires (D5).
- Pause the run on a scope change: touches run states, out of scope (D5).
- A per-coordinator steering credential to authenticate the sender: a second
  token kind in the auth provider, outside this issue; the record marks the
  coordinator sender `asserted` instead (D2a).
- Classifying steer text in Warren: Warren holds no mandate and interprets
  no controller content (D3a).
- A `c2.` cursor: forces every coordinator to restart its cursor for no gain,
  since `c1.` already tolerates a fingerprint change (D10).

## Constraints

- Mandate: reuse the existing inbox and steering-panel path; no UI change
  (D12).
- `--json` follows `src/cli/json-contract.ts` and `json-contract-table.ts`.
- Self-contained SQLite and Postgres migrations; #27 also adds migrations
  and changes the coordinator worker summary, so expect a rebase.
- No change to run states, harness steering capabilities or mid-run delivery
  (D13).
- Quality gates per AGENTS.md (`check:all`), file-size budget 500 lines for
  new files, no new wire-vocabulary duplicates.

## Open risks

- Two writes for a scope change (question, then steer row). A crash between
  them leaves a grant question whose external key names a steer ID with no
  row. Accepted: the question is visible to the human and harmless.
- The workload sees the attribution only as text; an agent may ignore it.
  GateReeve's check reads the record, not the transcript.
- Because every builtin harness is `spawn-only`, most steers to a running
  worker are refused 409 (unchanged). Coordinators steer queued runs or
  re-dispatch.
- #27 conflicts in `src/coordinators/` and the migration journal.
- Accepted boundary limits, both going into the gatereeve follow-up issue:
  (1) a defaulted or mislabeled `guidance` steer to a workload that has no
  GateReeve governance relies on that agent honoring the rule line, because
  Warren cannot classify text against a mandate it does not hold;
  (2) a run dispatched without the optional `workflowId` tag, including
  GateReeve's current governed dispatch, records a null run workflow until
  GateReeve passes its workflow ID at dispatch.

## Changes
