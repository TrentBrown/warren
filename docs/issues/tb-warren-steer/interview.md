# Interview - tb-warren-steer

**Feature start:** 2026-12-07
**Status:** concluded

Working design notes for TrentBrown/warren#28 (`warren steer` with recorded
authority), part of the CLI-parity program TrentBrown/warren#21. This is a
goal run: the human is not watching, so every entry below was answered by the
agent from the issue text, the #21 design section "Steering as recorded
authority", the #23 coordinator design record (`docs/design/coordinators.md`)
and the existing code. Each entry records the options considered and how the
choice can be undone.

Grounding facts observed in the code before the interview:

- `POST /runs/:id/steer` already exists (`src/runs/steer.ts`). It takes
  `{body, priority?, fromActor?}`, sends the message through
  `RuntimeProvider.sendMessage`, and appends a `steer.sent` run event with
  `{messageId, priority, fromActor, body}`. `fromActor` is free text that no
  one checks.
- The workload reads steering only through the runtime adapters'
  `encodeInboxMessage`, which prefixes each message with
  `[STEERING] (priority: P)`. Every builtin agent declares
  `steering: spawn-only`, so a running run refuses a steer with 409.
- The console's steering panel (`src/ui/src/pages/run-detail/steering-panel.tsx`)
  posts `{body}` only.
- There is no `warren steer` CLI command, and the SDK has `steer()`.
- Warren runs carry no workflow identity. GateReeve's `workflowId` is its own
  opaque ID. A GateReeve park posts a Warren question (`qst_…`) with the run
  ID through the questions inbox (`docs/design/questions-inbox.md`).
- The coordinator change cursor fingerprints only `state`, `failureReason`,
  `prUrl`, `prState` and `endedAt`.

## Entries

### D1. Where does the steer record live?

- **Question:** Is the record new storage, or is it the existing `steer.sent`
  event payload plus the inbox row?
- **Answer:** A new table, `run_steers`, one row per steer request, in both
  dialects. The events stay the timeline; the table is the queryable
  authority record GateReeve reads.
- **Answered by:** agent
- **Options:** (a) extend only the `steer.sent` payload; (b) add columns to
  `run_inbox`; (c) a new `run_steers` table.
- **Reversibility:** Additive migration; dropping the table reverts it. (a)
  was rejected because events are append-only telemetry with no index by
  question or sender, and scope-change steers deliver nothing. (b) was
  rejected because only the K8s provider writes `run_inbox`; the local and
  Docker providers keep their own inbox.
- **Decision:** New `run_steers` table, self-contained migration.

### D2. Who is the sender, and how is it checked?

- **Question:** How does a steer name its sender, and what does Warren verify?
- **Answer:** `coordinatorId` (`crd_…`) names a coordinator sender, checked
  with the #23 existence check `requireCoordinator`. Without it the sender is
  the human operator. The legacy free-text `fromActor` stays accepted for an
  operator steer as an unverified display name. Warren also records the
  admitted actor kind of the request (`operator` today).
- **Answered by:** agent
- **Options:** (a) trust `fromActor`; (b) require a coordinator for every
  steer; (c) coordinator when named, else operator.
- **Reversibility:** The field names are wire contract; renaming later is a
  breaking change, so the names follow #23 (`coordinatorId`, `--parent`).
- **Decision:** (c). A `coordinatorId` together with `fromActor` is refused
  (400), so a coordinator steer never carries an unverified second name.

### D2a. Is the coordinator sender verified or asserted? (design review F1)

- **Question:** The planning review found that an existence check does not
  prove that the coordinator sent the steer. What does the record claim?
- **Answer:** Warren V1 has one authenticated principal, the operator token
  (SECURITY.md); a coordinator session holds that same token and has no
  credential of its own. So the record separates the two facts instead of
  merging them: `principal` is the authenticated actor kind Warren verified
  (`operator`), and `sender` is the attribution the principal asserted. Every
  sender is an assertion, the operator included: a coordinator session that
  omits `coordinatorId` looks exactly like a human (design review round 5).
  A coordinator sender's existence is checked; nothing more is proven. The
  record says so with `sender.verification: "asserted"` on every steer, and
  the workload header says `from: coordinator crd_… (asserted)` or
  `from: operator (asserted)`. A coordinator
  credential is out of scope; it would add a second token kind to the auth
  provider.
- **Answered by:** agent
- **Options:** (a) mint a per-coordinator steering secret at
  `POST /coordinators`; (b) record the coordinator as asserted and the
  authenticated principal separately; (c) record only the principal.
- **Reversibility:** Additive. A later credential per coordinator or per
  human can raise `verification` to `authenticated` for that sender without
  changing the record shape. (c) loses the coordinator attribution #21 asks for.
- **Decision:** (b). Supersedes the D2 phrase "names a coordinator sender".

### D3. What kinds exist, and what is the default?

- **Question:** How is the kind given, and what happens when it is omitted?
- **Answer:** `kind` is one of `answer`, `guidance`, `scope-change`. Omitted
  means `guidance`, so the console panel and existing SDK callers keep
  working unchanged.
- **Answered by:** agent
- **Options:** (a) required kind (breaks the console and SDK callers);
  (b) default `guidance`.
- **Reversibility:** Making it required later is a breaking change; the
  default can be removed in a future contract version.
- **Decision:** (b), narrowed by D3a.

### D3a. Can a caller bypass the scope-change refusal by mislabeling? (design review F2)

- **Question:** The planning review found that a sender can omit the kind,
  or label a scope change as guidance, and the workload receives it. How is
  that handled?
- **Answer:** Warren cannot judge whether text stays inside a mandate it
  does not hold; the kind is the sender's declaration. Two changes make the
  declaration explicit and checkable: (1) a steer that names a
  `coordinatorId` must state its `kind` (400 without it), so only the
  legacy operator paths (console panel, SDK callers without a kind) are
  defaulted; (2) the record stores `kindSource: "declared" | "default"`.
  GateReeve's mandate check (the follow-up issue the mandate allows) reads
  each delivered `guidance` or `answer` record, including its body and kind
  source, against the run's mandate, and treats a mislabeled scope change
  as a violation it parks on. Warren's refusal covers a declared scope
  change; the GateReeve check covers a mislabeled one.
- **Answered by:** agent
- **Options:** (a) require a kind on every steer (breaks the console panel,
  which the mandate says to reuse unchanged); (b) require it for coordinator
  senders and record defaults; (c) classify text in Warren.
- **Reversibility:** Requiring the kind for operators later is a contract
  tightening the console would need to follow.
- **Decision:** (b). (c) was rejected: Warren holds no mandate and
  interprets no controller content (questions-inbox design).

### D3b. Where is a mislabeled scope change stopped before it is applied? (design review round 6, after the human chose to continue)

- **Question:** The sixth planning review still found that a steering-panel
  steer, defaulted to guidance, reaches the workload, and nothing stops a
  scope change inside it before a later GateReeve check. Where is it
  stopped?
- **Answer:** At the workload, which is the only place that holds the
  mandate. The governed agent (a GateReeve goal run) already refuses work
  outside its fixed mandate and parks on a needed mandate change. Warren
  makes that rule part of every delivered steer: after the attribution
  header, each `guidance` or `answer` message carries one fixed rule line,
  `Rule: this steer is <kind>; it must stay inside your mandate. If
  following it would change your scope, do not apply it: ask for a grant
  (or park) instead.` A steer with a defaulted kind says
  `kind: guidance (undeclared)`. So a mislabeled or defaulted scope change
  reaches the agent explicitly marked as unauthorized for scope, and the
  agent's own governance refuses it; the record keeps the body and kind
  source for the follow-up GateReeve check to audit.
- **Answered by:** agent
- **Options:** (a) require a declared kind on every steer and add a kind
  selector to the console panel; (b) the rule line in every delivered steer;
  (c) classify text in Warren.
- **Reversibility:** The rule line is one formatter; (a) can be added later
  without changing the record.
- **Decision:** (b). (a) still lets a sender declare a scope change as
  guidance, so it moves the problem without closing it; (c) needs the
  mandate Warren does not hold.

### D4. What does an answer link to?

- **Question:** "An answer to an open question or park, linked to that
  question." What is the link?
- **Answer:** `questionId`, a Warren questions-inbox ID. A GateReeve park
  already posts a Warren question, so the park is reached through its
  question. The question must exist (404), must not be withdrawn (409), and
  when it names a run it must be this run (409). Only an `open` question
  is accepted; an `answered` or `withdrawn` question is 409 (design review
  F4: the mandate says an answer links to an open question or park). A grant
  request Warren filed for a scope change is never an answer target (D5a).
  The steer does not change the question's state:
  Warren interprets no question content.
- **Answered by:** agent
- **Options:** (a) free-text external reference; (b) Warren question ID;
  (c) both.
- **Reversibility:** Adding an external reference later is additive.
- **Decision:** (b). `questionId` is required for `answer` and refused (400)
  for the other kinds.

### D5. What does "scope change is refused" do in Warren?

- **Question:** How is a scope change refused but turned into a grant
  request or a park, never applied silently?
- **Answer:** Warren records the steer with disposition `refused`, delivers
  nothing to the workload, and files a grant request as a Warren question
  (`externalKey` `warren-steer:<steerId>`, linked to the run and project,
  options `grant` and `decline`). It appends a `steer.refused` run event.
  The human answers in the console's "Needs input" page. Parking is
  GateReeve's own action and stays outside Warren. The granted path is
  D5a.
- **Answered by:** agent
- **Options:** (a) 409 error and nothing stored; (b) record and file a
  question; (c) record and pause the run.
- **Reversibility:** The grant question is ordinary questions-inbox data; the
  behavior can change without migration. (a) loses the record the issue asks
  for; (c) touches run states, which the questions design keeps out of scope.
- **Decision:** (b). HTTP 200 with `steer.disposition: "refused"` and the
  grant question. The grant question gives its approver the full request
  (design review round 7): title `Scope change requested for run <runId>`,
  and a body that states the sender (and that it is asserted), the run, its
  agent and project, the run and sender workflow IDs, the steer ID, and the
  requested change verbatim, followed by what each option means. Options:
  `grant` ("Grant: the controller may re-dispatch or amend its mandate with
  this scope") and `decline`. The CLI prints the result record and exits 1, so a script
  never mistakes a refusal for delivery.

### D5a. Does Warren ever deliver a granted scope change? (design review rounds 2 and 3)

- **Question:** The second planning review found that an `answer` steer
  linked to the open grant question would deliver the scope change before
  the human decides. A first fix let a later `scope-change` steer cite the
  answered grant question; the third review found that Warren cannot tell a
  human's `grant` answer from a coordinator's, because both hold the same
  operator token (D2a). How does a grant take effect?
- **Answer:** Never through `POST /runs/:id/steer`. Warren always refuses a
  scope change, and the answered grant question is the human's authority
  for the controller to act through its own governed channel: a new
  dispatch with the expanded scope, or a GateReeve mandate amendment. An
  `answer` steer may not link to a grant question at all (409), whatever its
  state. The question's answer stays opaque to Warren, as the questions
  design requires.
- **Answered by:** agent
- **Options:** (a) answering the grant question delivers automatically;
  (b) a second scope-change steer citing the answered grant question;
  (c) no delivery path in Warren; the grant authorizes a new dispatch or a
  mandate amendment outside the steer route.
- **Reversibility:** A delivery path can be added once Warren can
  authenticate a human answer separately from a coordinator (a later
  credential, D2a).
- **Decision:** (c). (a) and (b) let a coordinator holding the operator
  token grant itself.

### D6. What is "which workflow"?

- **Question:** Warren runs carry no workflow identity. What does the steer
  record?
- **Answer:** An optional opaque `workflowId` the sender supplies (at most
  200 characters), recorded as given. GateReeve uses its own workflow ID.
- **Answered by:** agent
- **Options:** (a) a new run column set at dispatch; (b) a steer field.
- **Reversibility:** Additive; a later dispatch-time workflow tag can fill it
  by default.
- **Decision:** (b), extended by D6a.

### D6a. What if no workflow is named? (design review F3)

- **Question:** The planning review found that an optional `workflowId`
  leaves steers without workflow attribution. What does the record carry?
- **Answer:** Two workflow facts, both always present as fields: the run's
  own coordinator tag (`runCoordinatorId`, copied from `runs.coordinator_id`
  at send time; the #23 parent is the workflow Warren itself knows), and
  the sender's `workflowId` (the controller's own workflow ID, such as
  GateReeve's). Each is `null` only when that workflow does not exist: an
  untagged run has no coordinator, and a plain operator nudge has no
  controller workflow. A coordinator sender may steer only its own workers:
  the run's `coordinator_id` must equal the sender's `coordinatorId`
  (409 `steer_not_coordinator_worker` otherwise), so a coordinator steer
  always belongs to the coordinator's workflow. The operator may steer any
  run.
- **Answered by:** agent
- **Options:** (a) require `workflowId` on every steer (breaks the console
  panel and has no value for plain-terminal coordinators); (b) add a
  dispatch-time workflow column to runs (outside the mandate's scope);
  (c) record the run's coordinator plus the optional controller workflow.
- **Reversibility:** A dispatch-time workflow tag can be added later and
  copied the same way.
- **Decision:** (c).

### D6b. How does Warren know the workflow of an untagged run? (design review round 7)

- **Question:** The seventh review found that an operator steer to an
  untagged run that belongs to a controller workflow records no workflow.
  How does Warren know which workflow a run belongs to?
- **Answer:** From dispatch. `POST /runs` accepts an optional opaque
  `workflowId` (at most 200 characters, like the steer field) and stores it
  on the run (`runs.workflow_id`); `warren run --workflow <id>` sets it, and
  the infra-lost and provider retries copy it like `coordinatorId`. Every
  steer record then carries `runWorkflowId`, copied from the run. A steer's
  own `workflowId`, when given, must equal the run's when the run has one
  (409 `steer_workflow_mismatch`). A run dispatched without a workflow and
  without a coordinator belongs to none, and the record says so with two
  nulls. Wiring GateReeve's governed dispatch to pass its workflow ID is part
  of the GateReeve follow-up issue.
- **Answered by:** agent
- **Options:** (a) require `workflowId` on every steer; (b) a dispatch-time
  workflow tag copied into the record; (c) leave the record null.
- **Reversibility:** Additive column in the same self-contained migration.
- **Decision:** (b). Supersedes D6's "a new run column set at dispatch" being
  rejected: without it Warren cannot attribute an operator steer to a
  workflow.

### D7. How does the workload see the attribution?

- **Question:** How do sender, kind and time reach the agent without a
  second inbox path?
- **Answer:** The steer domain composes the delivered message body with one
  attribution header line, then sends it through the existing
  `RuntimeProvider.sendMessage`. The adapters' `[STEERING] (priority: P)`
  prefix and spawn-time folding stay unchanged. The inbox `fromActor` becomes
  the verified sender (`coordinator:crd_…` or `operator[:name]`).
- **Answered by:** agent
- **Options:** (a) add attribution fields to `SteeringMessage` and every
  provider's inbox store; (b) a header line in the body.
- **Reversibility:** The header is plain text; switching to structured
  fields later changes one formatter.
- **Decision:** (b). Header shape:
  `[steer stc_… · kind: guidance · from: coordinator crd_… "label" · sent: <ISO> · re: question qst_…]`.

### D8. Which refusals store nothing?

- **Question:** Which refusals leave a record?
- **Answer:** Malformed input (400), unknown run, coordinator or question
  (404), terminal run (400 as today), and harness capability or question
  state conflicts (409) store nothing, as the questions inbox does. A scope
  change is recorded as `refused`. A delivery the runtime rejects after the
  record was written is kept with disposition `failed` and a `steer.failed`
  event, then the error is returned.
- **Answered by:** agent
- **Options:** (a) record every attempt; (b) record only accepted requests;
  (c) the split above.
- **Reversibility:** Behavioral; changeable without migration.
- **Decision:** (c). The record is written before the send, so a delivered
  message always has a record.

### D9. How is the record exposed for GateReeve?

- **Question:** What surface lets GateReeve check a steer against its
  mandate?
- **Answer:** `GET /runs/:id/steers` (`readOperator`) returns every steer of
  the run, oldest first, at most 500 per run. Each record carries sender,
  admitted actor, kind, body, question link, workflow ID, priority,
  disposition, inbox message ID, grant question ID and time. The CLI reads
  it with `warren steers <run-id>`. The GateReeve-side mandate check is
  filed as a follow-up issue in TrentBrown/gatereeve, not built here.
- **Answered by:** agent
- **Options:** (a) per-run list; (b) also a global `/steers` query.
- **Reversibility:** A global query is additive later.
- **Decision:** (a). A run accepts at most 500 steers; the 501st is 409, so
  the list never truncates.

### D10. How do steers show up for coordinators?

- **Question:** "Steers show up as events in `tail` and in
  `runs --parent --changed-since`." How?
- **Answer:** `tail` already prints run events; the `steer.sent`,
  `steer.refused` and `steer.failed` events carry the steer ID, kind, sender
  and links. Each worker in `GET /coordinators/:id/runs` gains `steers`:
  the run's compact steer summaries `{id, kind, disposition, sentAt,
  senderKind, coordinatorId}`, oldest first (at most 500, the per-run
  limit). The fingerprint includes the steer count, so a new steer marks
  the worker changed, and the changed worker carries every steer, so a
  coordinator that polls after two steers sees both (design review round 4,
  F2). The coordinator deduplicates by steer ID. The cursor prefix stays
  `c1.`: an older cursor reads every worker as changed once, which the
  design already allows (it can repeat, it never misses).
- **Answered by:** agent
- **Options:** (a) only `steerCount` and `lastSteer` (misses earlier steers
  between polls); (b) a steer watermark in a `c2.` cursor (needs commit-order
  guarantees Postgres does not give a sequence); (c) the full compact steer
  list on each listed worker.
- **Reversibility:** Response fields are additive; a later watermark can
  trim the list.
- **Decision:** (c), keeping `c1.`.

### D11. What does a spectator see?

- **Question:** Steer events carry coordinator IDs and question links. Do
  public spectators see them?
- **Answer:** The new kinds `steer.refused` and `steer.failed` are added to
  the public projection's internal-kind denylist, and `steer.sent` keeps its
  current public visibility but loses the new coordinator, workflow and
  question fields in the public projection. The run projection already
  hides `coordinatorId` from spectators.
- **Answered by:** agent
- **Options:** (a) hide all steer events publicly (changes existing public
  behavior); (b) keep existing visibility and strip the new fields.
- **Reversibility:** Projection rules are code-only.
- **Decision:** (b).

### D12. Console and UI scope

- **Question:** Does the console change?
- **Answer:** No. The steering panel keeps posting `{body}`, which records an
  operator guidance steer. No UI file changes, so the ui-visual and
  design-review gates are not triggered. Showing steer records in the
  console is a possible follow-up.
- **Answered by:** agent
- **Options:** (a) add kind/sender controls to the panel; (b) no UI change.
- **Reversibility:** UI work can be added later without contract change.
- **Decision:** (b).

### D13. Running runs and spawn-only harnesses (meta: scope boundary)

- **Question:** Every builtin harness is `spawn-only`, so a steer to a
  running run is refused 409 before anything is stored. Does this feature
  change that?
- **Answer:** No. Mid-run delivery is a runtime capability outside the
  mandate. The steer is checked against the capability exactly as today.
  A scope-change steer delivers nothing, so it skips the capability and
  sandbox checks and is recorded for a running run too.
- **Answered by:** agent
- **Options:** (a) keep the capability gate; (b) queue steers for a later
  continue.
- **Reversibility:** Unchanged behavior.
- **Decision:** (a).

## Closing summary

Solid: the record (D1), sender (D2), kinds (D3 to D5), exposure (D9) and
coordinator visibility (D10). Accepted risk: a scope-change request writes a
question and then the steer row in two writes; a crash between them leaves an
orphan grant question that names the steer ID in its external key. Open for
GateReeve: the mandate check itself (follow-up issue). Coordination: #27
builds in parallel and also changes the coordinator worker summary and
fingerprint, so a rebase conflict there is expected.
