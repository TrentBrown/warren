# Steering authority

**Kind:** contract
**Design state:** approved
**Delivery:** unscheduled
**Arrived:** 2026-12-08
**Current truth:** `src/core/wire-steer.ts` (vocabulary), `src/steers/` (rules, attribution, grant requests), `src/runs/steer.ts` (inbox delivery), `src/db/repos/steers.ts` and `src/db/schema/steers-*.ts` (storage), `src/server/handlers/runs/pause-resume.ts` (HTTP), `src/client/steers.ts` (SDK), `src/cli/commands/steer.ts` (CLI)

A steer is a recorded act of authority, never untracked chat. A
coordinating session, a human operator or GateReeve can steer a Warren
run. Warren records who sent the steer, when, to which run and workflow,
and what kind of message it is. Warren delivers answers and guidance
through the existing inbox, refuses every scope change, and exposes the
record so GateReeve can check it against the run's mandate. It is part of
the CLI-parity program (TrentBrown/warren#21, issue #28). It builds on
[coordinator identity](./coordinators.md).

## 1. Contract

| Route | Policy | Result |
|---|---|---|
| `POST /runs/:id/steer` | `dispatch` | 200 `{steer, message?, grantRequest?}` |
| `GET /runs/:id/steers` | `readOperator` | 200 `{steers}`, oldest first; 404 for an unknown run |

The steer body is
`{body, kind?, coordinatorId?, fromActor?, questionId?, workflowId?, priority?}`.
Unknown keys are 400.

- **Kinds.** `answer` answers an open question. `guidance` stays inside
  the run's mandate. `scope-change` asks to change the mandate.
- **Default kind.** An omitted kind means operator `guidance`, recorded
  with `kindSource: "default"`. The console's steering panel posts
  `{body}` only and keeps working unchanged. A coordinator sender must
  state the kind.
- **Sender.** `coordinatorId` names a coordinator sender. It must exist
  (404), and the run must be that coordinator's worker
  (409 `steer_not_coordinator_worker`). Without it, the sender is the
  operator, optionally named by the unverified `fromActor`. Sending both
  is 400.
- **Answers.** An `answer` needs `questionId`: an open questions-inbox
  question of this run, or of no run. A question that is not open,
  belongs to another run, or is a Warren grant request is
  409 `steer_question_not_answerable`. Other kinds refuse `questionId`
  (400). A GateReeve park posts a Warren question, so a park is answered
  through its question.
- **Workflow.** `workflowId` is the sender's workflow ID. When the run
  has a workflow tag, the two must match (409 `steer_workflow_mismatch`).
  `POST /runs` accepts the same optional `workflowId` and stores it as
  `runs.workflow_id`. It is shown to operators, omitted from the public
  projection, and copied by the infra-lost and provider retries.
- **Limits.** The body is 1 byte to 16 KiB of UTF-8 with no NUL.
  `workflowId` is at most 200 characters. A run holds at most 500 steers;
  the next one is 409 `run_steer_limit`.
- **Refusals.** A terminal run is 400. A harness that cannot consume the
  steer is 409, under the same rules as before this contract
  (`frontmatter.steering`). Every refusal above stores nothing.

### 1.1 What Warren does with each kind

- **`answer` and `guidance`: delivered.** Warren writes the record, then
  sends the message through `RuntimeProvider.sendMessage`. This is the
  inbox path every runtime and adapter already uses. Warren then settles
  the record as `delivered` with the inbox message ID and appends
  `steer.sent`. If the runtime refuses the send after the record was
  written, the record becomes `failed`, Warren appends `steer.failed`, and
  the original error is returned. A failure after the runtime accepted the
  message (for example writing the event) leaves the record `delivered`.
  A record that reads `delivered` with no `messageId` means Warren stopped
  between writing it and the runtime's answer, so the outcome is unknown.
- **`scope-change`: always refused.** Nothing is delivered. Warren files a
  grant request in the questions inbox. Its external key is
  `warren-steer:<steerId>`, its title is
  `Scope change requested for run <runId>`, and its options are `grant`
  and `decline`. The body states the asserted sender, the run, its agent,
  project and workflows, and the requested change verbatim. Warren then
  records the steer as `refused`, appends `steer.refused`, and returns 200
  with the `grantRequest`. A body that matches a secret pattern is 422,
  the same screen the questions inbox uses. The answered grant is the
  human's authority for the controller to act through its own channel: a
  new dispatch with the expanded scope, or a GateReeve mandate amendment.
  Warren never delivers a scope change. Under one operator token it cannot
  tell a human's answer from a coordinator's.

### 1.2 The record

`{id, runId, sentAt, principal, sender, kind, kindSource, body,
questionId, workflowId, runCoordinatorId, runWorkflowId, priority,
disposition, messageId, grantQuestionId}`.

- **ID.** `stc_` plus 12 base32 characters.
- **Principal.** `principal` is the authenticated actor kind (`operator`
  today).
- **Sender.** `sender` is the attribution that principal asserted.
  Coordinator senders also carry the coordinator's `label`. Every sender
  carries `verification: "asserted"`, because Warren V1 proves only the
  operator token and a coordinator session holds the same token. A later
  credential per coordinator or per human can add `authenticated` without
  changing the shape.
- **Run tags.** `runCoordinatorId` and `runWorkflowId` copy the run's tags
  when the steer was sent.
- **Disposition.** `disposition` is `delivered`, `refused` or `failed`.

## 2. What the workload sees

A delivered steer reaches the agent as an attributed message: one header
line, one fixed rule line, then the sender's text.

```text
[steer stc_… · kind: answer · from: coordinator crd_… "label" (asserted) · sent: 2026-12-08T10:00:00.000Z · re: question qst_…]
Rule: this steer is answer; it must stay inside your mandate. If following it would change your scope, do not apply it: ask for a grant (or park) instead.
<body>
```

- **Undeclared kind.** A defaulted kind reads `kind: guidance (undeclared)`.
- **Workflow.** A sender `workflowId` adds `workflow: <id>`.
- **`fromActor`.** The inbox `fromActor` is the asserted sender:
  `coordinator:<id>`, `operator` or `operator:<name>`.
- **Unchanged.** The runtime adapters' `[STEERING] (priority: P)` prefix
  and spawn-time folding stay as they were, and so does the console panel.

The rule line puts the scope refusal where the mandate lives. A governed
workload, such as a GateReeve goal run, refuses work outside its fixed
mandate and parks on a needed change.

## 3. Events, tail and the coordinator feed

- **Event payloads.** `steer.sent` keeps `messageId`, `priority`,
  `fromActor` and `body`, and adds `steerId`, `kind`, `sender`,
  `questionId` and `workflowId`. `steer.refused` adds `body` and
  `grantQuestionId`. `steer.failed` adds `error`. All three are on the
  `system` stream, so `warren tail` prints them.
- **Spectators.** For a public spectator, `steer.refused` and
  `steer.failed` are dropped. `steer.sent` loses `sender`, `fromActor`,
  `questionId` and `workflowId`.
- **Coordinator feed.** Each worker in `GET /coordinators/:id/runs`
  carries `steers`: its compact summaries
  `{id, kind, disposition, sentAt, senderKind, coordinatorId}`, oldest
  first.
- **Change detection.** The worker fingerprint includes the steer count.
  Every steer event is also a namespaced Warren lifecycle notice
  (warren#27), so a new steer lists the worker again under `changedSince`
  and wakes `warren wait --parent`. The coordinator deduplicates by steer
  ID.
- **Cursor.** The prefix stays `c1.`. A cursor from before this change
  reads every worker as changed once, which can repeat a worker but never
  misses one.

## 4. CLI

- `warren steer <run-id> <message>` sends a steer. The flags are `--kind`,
  `--parent`, `--question`, `--workflow`, `--priority` and `--from`. A
  message of `-` is read from stdin.
  - Exit 0 when the steer was delivered.
  - Exit 1 with the `result` record when a scope change was refused, so a
    script never mistakes a refusal for delivery.
  - `--parent` without `--kind`, an unknown `--kind` or `--priority`, and
    `--from` with `--parent` are usage errors (exit 2). They send nothing.
- `warren steers <run-id>` prints the records.
- `warren run --workflow <id>` tags a dispatch.

Under `--json`, each command prints one `warren.cli/v1` record (warren#22).

## 5. What GateReeve checks

Warren guarantees the record:

- which principal authenticated, and which sender it asserted;
- the run and both workflows;
- the declared or defaulted kind and the exact body;
- the linked open question;
- the disposition.

Warren refuses a declared scope change. It does not judge whether a
`guidance` or `answer` body stays inside a mandate it does not hold. Two
limits were accepted at the design gate (2026-12-08) and are tracked in
TrentBrown/gatereeve#267:

1. **Mislabeled scope changes.** A workload without GateReeve governance
   relies on its agent honoring the rule line. GateReeve's check reads
   `GET /runs/:id/steers` (body, kind and `kindSource`) against the
   mandate.
2. **Legacy workflow tags.** Earlier dispatches can lack a workflow tag.
   GateReeve now sends `workflowId` and the admitted `coordinatorId` when
   present. See [coordinator recovery](../coordinator-skill.md#gatereeve-governed-workers).

## 6. Not in this contract

- **Mid-run delivery.** It is unchanged: every builtin harness is
  `spawn-only`, so a steer to a running worker of one is 409 as before.
- **Console.** There is no console view of steer records, and the steering
  panel is unchanged.
- **Authenticated senders.** No per-coordinator or per-human credential.
- **Content.** No text classification in Warren.
