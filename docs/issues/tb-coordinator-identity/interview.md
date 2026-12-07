# Interview - tb-coordinator-identity

**Feature start:** 2026-12-07
**Status:** concluded 2026-12-07
**Run:** GateReeve `35f1316d-060a-4814-82ca-447624d1de66` (full rigor, goal autonomy)
**Issue:** TrentBrown/warren#23, part of TrentBrown/warren#21

## Human grant cited by this run

**Answered by:** human

> start 1 and 2

Context: the manager thread relayed Trent's approval of wave 1 of
TrentBrown/warren#21. Item 2 is TrentBrown/warren#23. The manager's brief
names the scope (coordinator start, a parent tag on dispatch, `warren runs`
with `--parent` and `--changed-since`, HTTP, OpenAPI and CLI reference), the
constraint that the ID must serve as the sender identity for the later
`warren steer` work without building steer, the `--json` contract owned by
TrentBrown/warren#22, and the endpoint (a ready, unmerged PR).

The design brief is #21's "Coordinator identity" and "Waiting" sections:

- `warren coordinator start` returns an ID, not a T3 thread ID. Every worker
  is tagged with it, and `warren runs --parent <id>` is the durable list of a
  coordinator's workers, so a terminal session can resume after a restart or
  after its conversation is compacted.
- Codex has no background notification, so once per turn it checks
  `warren runs --parent <id> --changed-since <cursor>`.

Goal autonomy forbids asking the human. Every question below was answered by
the agent from the brief, the code and the repository rules.

## Facts gathered before the questions

- Warren has one operator principal. `Actor.kind` is `operator`, `public` or
  `run` (`src/server/types.ts`); there are no per-user identities.
- `runs` has no `updated_at` column and about forty write paths across eight
  repo modules (`src/db/repos/runs*.ts`, preview, eviction). A change marker
  bumped on every write would touch all of them.
- `runs.parent_run_id` already exists and means "continues from run X"
  (continue, replicate, rescue). A coordinator tag needs a different name.
- New tables follow the questions-inbox pattern: per-dialect schema files,
  a drizzle migration for SQLite and Postgres, RLS on Postgres
  (`check:rls`), a prefixed ID in `src/core/ids.ts`, a repo in
  `src/db/repos/`, and a capability flag in `GET /instance`.
- `src/runs/spawn/dispatch.ts`, `src/db/repos/runs.ts` and
  `src/client/client.ts` sit at or near the 500-line file budget; new code
  belongs in new modules.
- `GET /runs` is `readPublic`. `PUBLIC_RUN_FIELDS` is an allow-list, so a new
  run column is operator-only unless it is added there.
- The CLI already has a machine output contract (`--output ndjson|json|pretty`,
  `writeResult`, stable exit codes, errors on stderr). #22 is still unwritten
  on its branch (`tb-cli-json-output` has no commits and no feature docs).

## D1. What is a coordinator ID, and where does it live?

**Question:** Is the coordinator ID an opaque client-chosen string, or a
server record?

**Options:**
- (a) A server record in a new `coordinators` table with a Warren-minted ID
  (`crd_` plus the 12-character base32 suffix used by every other ID).
- (b) An opaque string the client invents and passes on dispatch; the server
  stores it on the run without checking it.
- (c) Reuse a run ID (the coordinator is "a run").

**Answer:** (a). The brief says "backed by the server" and "Warren's own".
A record lets dispatch refuse an unknown ID, so a typo never creates an
orphan worker list, and gives the later steer work a real sender to point at.
(b) cannot be validated and cannot carry sender facts. (c) conflates two
lifecycles; a coordinator is not a sandboxed workload.

**Answered by:** agent
**Reversibility:** additive table and ID prefix; removable by a later
migration while no steer rows reference it.
**Decision:** `coordinators` table, ID `crd_xxxxxxxxxxxx`.

## D2. What does a coordinator record hold?

**Question:** Which fields, given the steer work will use the ID as the
sender identity?

**Options:**
- (a) `id`, `label` (optional, operator-supplied, at most 200 characters),
  `createdAt`, and `createdBy` (the admitted actor kind at creation).
- (b) (a) plus a lifecycle (`open`/`closed`) and `closedAt`.
- (c) (a) plus free-form metadata JSON (host, thread link, model).

**Answer:** (a). The steer record needs a stable sender ID that resolves to
who created it; `createdBy` records the actor kind today and leaves room for
named principals later. A lifecycle (b) has no consumer in this issue, and a
closed coordinator would need dispatch and steer semantics this issue does
not define. Free metadata (c) invites storing T3 thread IDs or host names,
which the brief keeps out of the identity; `label` covers a human-readable
hint.

**Answered by:** agent
**Reversibility:** adding columns later is additive.
**Decision:** fields `id`, `label` (nullable), `createdAt` (ISO 8601),
`createdBy` (`operator` today).

## D3. Which HTTP and CLI surface manages coordinators?

**Question:** Which operations ship?

**Options:**
- (a) Start only: `POST /coordinators`, `warren coordinator start`.
- (b) Start, show and list: `POST /coordinators`, `GET /coordinators/:id`,
  `GET /coordinators`, with `warren coordinator start|show|list`.

**Answer:** (b). A coordinator whose context was compacted may have lost its
ID along with the conversation; `coordinator list` (newest first, with
labels) lets it recover. `show` confirms an ID before resuming. Both are thin
reads of one table.

**Answered by:** agent
**Reversibility:** routes can be removed before any external consumer
depends on them; additive otherwise.
**Decision:** (b). `POST` uses the `dispatch` policy (creating a coordinator
is preparation for dispatch); both reads use `readOperator`, because the
public spectator projection has no use for coordinator labels.

## D4. How does dispatch carry the parent coordinator?

**Question:** Field name, column, validation and CLI flag.

**Options:**
- Name: reuse `parentRunId` (already means "continues from"), or a new
  `coordinatorId`.
- Validation: store unchecked, or refuse an unknown coordinator.
- CLI flag: `--coordinator <id>`, `--parent <id>`, or an environment
  variable fallback (`WARREN_COORDINATOR_ID`).

**Answer:** `POST /runs` body field `coordinatorId`, stored in a new nullable
`runs.coordinator_id` column with an index on `(coordinator_id, created_at)`.
An unknown or malformed ID is refused before any spawn side effect, with the
same 4xx class the handler uses for other unknown body references, and no run
is created. The CLI flag is `warren run --parent <coordinator-id>`, matching
`warren runs --parent`. No environment fallback: a stray exported variable
would silently tag unrelated dispatches, and the flag is explicit.

**Answered by:** agent
**Reversibility:** additive column; an environment fallback can be added
later without breaking callers.
**Decision:** as answered. The column is plain text without a foreign key,
like the other run back-links, and is not added to `PUBLIC_RUN_FIELDS`.

## D5. Which runs inherit a coordinator automatically?

**Question:** Warren creates some runs itself (infra-lost auto-retry,
provider retry) and some on explicit request (continue, replicate, rescue).
Which inherit the source run's coordinator?

**Options:**
- (a) None; only an explicit `coordinatorId` tags a run.
- (b) Automatic retries inherit; explicit clones carry only what the request
  states.
- (c) Every derived run inherits.

**Answer:** (b). An automatic retry replaces the same attempt; without the
tag the coordinator would see its worker fail and never see the replacement.
An explicit clone is a new operator decision; tagging it implicitly would add
a worker to a coordinator's list behind its back. The request may still pass
`coordinatorId` on a clone.

**Answered by:** agent
**Reversibility:** a one-line change in each retry builder.
**Decision:** (b).

## D6. Which endpoint lists a coordinator's workers?

**Question:** Extend `GET /runs` with `?parent=`, or add a coordinator-scoped
route?

**Options:**
- (a) `GET /runs?parent=<id>&changedSince=<cursor>`.
- (b) `GET /coordinators/:id/runs?changedSince=<cursor>`.

**Answer:** (b). `GET /runs` is `readPublic`, paginated by offset, and
returns aggregate cost totals; a cursor list is a different contract, and
mixing them adds mutual-exclusion rules to one handler. The scoped route
returns 404 for an unknown coordinator for free and keeps the operator-only
policy in one place. `warren runs --parent <id>` maps onto it; `warren runs`
without `--parent` lists recent runs through the existing `GET /runs`
(`--project`, `--agent`, `--limit`), so the command is useful on its own.

**Answered by:** agent
**Reversibility:** a route can be added on `GET /runs` later as a thin alias.
**Decision:** (b), `readOperator`.

## D7. What is the `--changed-since` cursor?

**Question:** How does the server know which workers changed since a cursor,
given `runs` has no change marker?

**Options:**
- (a) A per-run revision column bumped on every write. Touches about forty
  write paths; one missed path silently drops a change.
- (b) The events table high-water mark. Running workers emit events
  constantly, so every running worker would read as changed each poll.
- (c) A stateless fingerprint cursor: the server hashes each worker's
  coordinator-visible status fields and returns the set of hashes as an
  opaque, versioned token. A later call returns workers whose current hash is
  not in the set (a changed or new worker), plus a fresh cursor.
- (d) Server-side snapshots keyed by cursor ID. Adds a write on every read
  and a retention policy.

**Answer:** (c). It needs no write-path changes, cannot miss a change in the
fingerprinted fields, does not repeat an unchanged worker, and survives a
server restart because it holds no state. The fingerprinted fields are what a
coordinator acts on: `state`, `failureReason`, `prUrl`, `prState` and
`endedAt`. Cost and token counters are excluded so a running worker is not
"changed" on every poll.

**Answered by:** agent
**Reversibility:** the cursor is versioned (`c1.` prefix); a later version
can switch mechanism while the server still accepts or cleanly refuses `c1`.
**Decision:** (c). Each worker contributes an 8-byte truncated SHA-256 of
the coordinator ID, run ID and fingerprint fields; the cursor is `c1.` plus
the base64url encoding of the sorted digests. A malformed cursor is a 400.
A cursor from another coordinator matches nothing, so every worker reads as
changed: safe, never a miss.

## D8. How large can a coordinator get?

**Question:** The cursor grows with the worker count (about 11 characters per
worker) and travels in a query string. Is there a bound?

**Options:**
- (a) No bound.
- (b) Refuse dispatch beyond 500 workers per coordinator (start a new
  coordinator), so a cursor stays near 5.5 KB.
- (c) Paginate the worker list.

**Answer:** (b). A coordinator fanning out hundreds of workers is far beyond
the program's trial; a clear refusal beats a URL that a proxy truncates.
Pagination (c) breaks the "one call per turn" model the brief describes.
Concurrent dispatches can overshoot by at most the number in flight; the
list and cursor stay correct either way.

**Answered by:** agent
**Reversibility:** the limit is one constant.
**Decision:** (b), HTTP 409 with code `coordinator_worker_limit`.

## D9. What does the worker list return?

**Question:** Full run rows or a compact projection?

**Options:**
- (a) Full run rows (include the rendered agent JSON; large).
- (b) A compact worker summary per run.

**Answer:** (b). A Codex coordinator polls once per turn; full rows waste its
context. The summary is `id`, `agentName`, `projectId`, `state`,
`failureReason`, `prUrl`, `prState`, `branch`, `costUsd`, `createdAt`,
`startedAt`, `endedAt`. `warren show <id>` remains the way to read one run in
full.

**Answered by:** agent
**Reversibility:** fields can be added without breaking consumers.
**Decision:** body `{coordinatorId, runs, total, cursor}` where `runs` is
every worker without `changedSince`, or the changed workers with it, oldest
first; `total` is the coordinator's worker count.

## D10. Which JSON output contract do the new commands follow?

**Question:** #22 defines the `--json` contract but has nothing written yet.

**Options:**
- (a) Invent a per-command `--json` flag now.
- (b) Emit through the existing `writeResult` contract (`--output
  ndjson|json|pretty`, errors on stderr, stable exit codes), so whatever #22
  layers onto that writer applies to the new commands unchanged; reconcile
  with #22's written contract before the PR is final, or at merge time if
  #22 lands first.

**Answer:** (b). The brief forbids inventing a different shape. Each new
command produces one JSON document (the HTTP body) and a pretty rendering;
it adds no flags of its own for output format.

**Answered by:** agent
**Reversibility:** an adapter at the command level.
**Decision:** (b). Recorded as a coordination point with #22.

## D11. Where else does the coordinator surface?

**Question:** Console UI, plan-runs, instance capabilities?

**Answer:** `GET /instance` advertises `capabilities.coordinators: true` so a
coordinator skill can detect support. `GET /runs/:id` shows `coordinatorId`
to operators. No console UI change and no plan-run support in this issue;
both are follow-ups.

**Answered by:** agent
**Reversibility:** additive.
**Decision:** as answered.

## D12. How does this prepare for `warren steer` without building it?

**Answer:** The steer work records a sender on each steer message. It can
store `senderCoordinatorId` referencing `coordinators.id` and resolve the
coordinator's `createdBy` and `label`; validating the sender is the same
existence check dispatch uses (exported from the coordinator domain module).
Nothing here writes steer records or changes `POST /runs/:id/steer`.

**Answered by:** agent
**Reversibility:** not applicable (no steer code).
**Decision:** expose `requireCoordinator(id)` in the domain module and
document the intended steer use in the design record.

## D13. How does `--json` support avoid depending on #22 landing first?

**Question:** The design review (round 1, finding F1) found that D10 lets
this PR become ready without `--json` support if #22 has not landed. #22's
draft design now exists on its branch (not committed): a global `--json`
equal to `--output json`, `warren.cli/v1` records routed through
`writeResult` and `commandFailure`, and a `JSON_CONTRACT` table checked by a
test. How does this branch satisfy mandate constraint 2?

**Options:**
- (a) Add a command-local `--json` flag now. It would shadow #22's global
  flag after rebase and invents a second mechanism.
- (b) Emit `warren.cli/v1` envelopes from the new commands now. Duplicates
  #22's emit helpers before they exist and may diverge from its final
  contract.
- (c) Stack this PR on #22's branch. The mandate says branch from
  `origin/main`, and #22 has no commits to stack on.
- (d) Conform by construction (output only through `writeResult`,
  `commandFailure` and one usage-error helper), merge after #22 as the
  manager stated, and make the rebase an explicit step: if #22 merges before
  this PR's final candidate, rebase, add the `JSON_CONTRACT` entries and test
  with `--json`; otherwise the PR description states the dependency and a
  follow-up issue tracks the rebase.

**Answer:** (d). It is the only option that neither invents a shape nor
departs from the mandate's branch rule, and it leaves no silent gap: either
the final head carries `--json` support, or the PR says plainly that it
merges after #22 and needs the rebase step.

**Answered by:** agent
**Reversibility:** fully; the rebase step is mechanical.
**Decision:** (d). Supersedes the reconciliation wording of D10.

## D14. What if #22 has not merged when this branch is otherwise ready?

**Question:** The design review (round 2, F1) found that D13's fallback
(state the dependency, file a follow-up) still allows a ready PR without
`--json` support.

**Options:**
- (a) Rebut the finding. Not defensible: the fallback head would really lack
  `--json`.
- (b) Make #22's presence on the base a condition of the final candidate; if
  it is not met when all else is done, park behind the open PR with the
  blocker listed, as goal autonomy's park rule prescribes.

**Answer:** (b).

**Answered by:** agent
**Reversibility:** fully.
**Decision:** (b). Supersedes D13's fallback branch; D13's conformance by
construction stands.
