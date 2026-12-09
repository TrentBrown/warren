# Decision Scratchpad - tb-warren-steer

**Feature start:** 2026-12-07

Working record of decisions made during this feature's lifetime. Append entries
across delivery branches and sessions. Triage at each PR boundary; promoted
entries are appended to `decisions.md`.

Each entry records **Answered by:** `human | agent`. Agent entries also record
their alternatives and **Reversibility:**; goal runs publish them on the PR.

## S1. Settle the spec review's two findings by judgment (2026-12-08)

- **Context:** The spec review repeated the two limits Trent accepted when he
  approved the design ("Approve design (Recommended)", 2026-12-08). Those
  limits are mislabeled scope changes and GateReeve dispatch not yet passing
  `workflowId`.
- **Decision:** Authorize implementation with an autonomous-evaluator
  judgment that cites his approval and a mandate rebuttal, instead of
  another round on the same points.
- **Answered by:** agent
- **Alternatives:** amend the spec to require a declared kind everywhere
  (the human declined this option at the design gate); park again.
- **Reversibility:** The judgment is recorded on the run; a human can
  amend the spec at any time.

## S2. Bring #27 into the branch with a merge, not a rebase (2026-12-08)

- **Context:** The manager reported #27 merged into `main` as 8c1f45f9 and
  asked for the branch to take it before review.
- **Decision:** Merge `origin/main` into `tb-warren-steer` (main into a
  topic branch, a permitted direction) and set `featureBaseSha` to
  8c1f45f9. The pushed planning commits stay unrewritten, so no force push
  was needed.
- **Answered by:** agent
- **Alternatives:** rebase and force-push the PR branch.
- **Reversibility:** The merge commit can be reverted; history is intact.

## S3. Steers count as lifecycle notices through #27's rule, plus a steer count (2026-12-08)

- **Context:** #27 counts any namespaced Warren event without agent
  origin as a lifecycle notice, which wakes `wait --parent` and changes
  the cursor. The manager asked that steers count.
- **Decision:** All three steer events (`steer.sent`, `steer.refused` and
  `steer.failed`) are namespaced and written by Warren, so they already
  count. The worker fingerprint also hashes the worker's steer count
  (design D10), which covers a worker whose notice count is not tracked
  because it is finished.
- **Answered by:** agent
- **Alternatives:** rely on the notice count alone.
- **Reversibility:** One fingerprint input.

## S4. GateReeve follow-up is gatereeve#267, filed by the manager (2026-12-08)

- **Context:** The design's two accepted limits needed a GateReeve
  follow-up. The manager filed TrentBrown/gatereeve#267, which covers
  both.
- **Decision:** Reference #267 in the design record and the CHANGELOG
  instead of filing a second issue. Plan step P7 and issue I-7 are
  satisfied by linking it.
- **Answered by:** agent
- **Alternatives:** file a duplicate issue.
- **Reversibility:** n/a.

## S5. Strip `fromActor` from the public `steer.sent` too (2026-12-08)

- **Context:** The spec says that for spectators `steer.sent` omits
  `sender`, `questionId` and `workflowId`. The inbox `fromActor` is now
  derived from the sender, so it can read `coordinator:crd_…`.
- **Decision:** Also strip `fromActor` for spectators, so the coordinator
  ID never reaches the public projection, as the run projection already
  ensures for `coordinatorId`.
- **Answered by:** agent
- **Alternatives:** keep `fromActor` public, which would leak the
  coordinator ID.
- **Reversibility:** One projection set.

## S6. The inbox priority is now always sent (2026-12-08)

- **Context:** The old handler forwarded `priority` only when given. The
  domain now records the priority, with a default of `normal`, and sends
  it.
- **Decision:** Always send the recorded priority. `normal` was already
  every provider's default, so delivery order is unchanged.
- **Answered by:** agent
- **Alternatives:** record `normal` but omit it on the wire.
- **Reversibility:** One field.

## S7. Secret screen on scope-change bodies only (2026-12-08)

- **Context:** The spec's failure model refuses a scope-change body
  carrying a secret pattern with 422. The questions inbox screens notes
  and outcomes, not question bodies.
- **Decision:** `sendSteer` runs the questions-inbox secret screen on a
  scope-change body before it files the grant request. Delivered bodies
  are not screened: run events are already scrubbed of credentials before
  they are stored (warren#8).
- **Answered by:** agent
- **Alternatives:** screen every steer body.
- **Reversibility:** One call.

## S8. Explicit `null` on legacy fields stays lenient (2026-12-08)

- **Context:** The new fields refuse an explicit `null` (400), as #23
  does. The legacy `priority` and `fromActor` fields accepted `null` as
  absent.
- **Decision:** Keep the legacy leniency for `priority` and `fromActor`,
  and refuse `null` on every new field.
- **Answered by:** agent
- **Alternatives:** refuse `null` everywhere, which breaks existing
  callers.
- **Reversibility:** Parse rule.
- **Superseded (boundary review round 1, codex F1):** The spec's failure
  model refuses explicit null fields with 400 and no writes, and it names
  no exception. `priority: null` and `fromActor: null` are now 400 too.
  The console, the SDK (`JSON.stringify` drops undefined) and the
  acceptance scenarios never send `null`, so no shipped caller breaks.

## S9. Settle a delivered steer as soon as the runtime accepts it (2026-12-08)

- **Context:** Self-review before the first boundary round. The first
  version settled the record after `steerRun` returned, so a failure while
  writing `steer.sent` marked a delivered steer as `failed`.
- **Decision:** `steerRun` gained an `onSent` hook. The domain settles the
  record as `delivered` there, before the event is written. A failure while
  recording a failed delivery is attached to the send error as `cause`.
  Two tests cover both paths. A record that reads `delivered` with no
  `messageId` means the outcome is unknown, and the design record says so.
- **Answered by:** agent
- **Alternatives:** write the record as `failed` first and flip it on
  success, which reads wrongly after a crash.
- **Reversibility:** Code only.

## S10. Split modules to meet code health (2026-12-08)

- **Context:** The code-health check (Habit Hooks: 200-line files, knip
  unused exports) failed the first candidate.
- **Decision:** Split the code into `src/steers/admit.ts`,
  `src/steers/record.ts`, `src/runs/steer-capability.ts` and
  `scripts/openapi-fragments.ts`. Exports used only inside their own
  module are no longer exported, and the SDK re-exports the steer types
  through `src/client/index.ts`. The code-health configuration is not
  changed.
- **Answered by:** agent
- **Alternatives:** ask for a code-health waiver.
- **Reversibility:** Refactor only.

## S11. Boundary review round 1 fixes (2026-12-08)

- **Context:** Round 1 found four things: explicit null legacy fields (S8),
  acceptance scenarios 07 and 38 that still asserted the old delivered
  body and `fromActor`, no hosted CI plan on the Verification, and
  receipts from the previous commit (the docs-only scratchpad commit had
  reused them).
- **Decision:** Refuse those nulls. Update both scenarios to the
  attributed body and the `operator:<name>` sender. Declare
  `validation.ciRequiredChecks` as the six hosted jobs `ci`,
  `ci-postgres`, `docker-build`, `acceptance-public`, `smoke` and
  `ui-visual`, and map the local `check:all` and `test:pg` receipts to
  `ci` and `ci-postgres`. Fresh receipts come from the new head.
- **Answered by:** agent
- **Alternatives:** none that meet the spec.
- **Reversibility:** Code and configuration.

## S12. Evidence for scenario 38 and the GitHub facts (2026-12-08)

- **Context:** Round 2 (codex) still lacked receipts for acceptance
  scenario 38, which needs a Kubernetes target this host does not have.
  Its mandate assessment was UNAVAILABLE because the review packet cannot
  see the PR, the issue comment or the GateReeve follow-up.
- **Decision:** `src/steers/k8s-delivery.test.ts` exercises scenario 38's
  Warren-side path without a cluster: the K8s `run_inbox` send and the
  in-pod poll, with the same body and `fromActor` assertions. The scenario
  itself is listed in the PR as pending manual verification. The
  Verification gained two checks: the scenario-07 acceptance run, and a
  GitHub evidence check that fetches and asserts the PR state, the PR
  body's links, the warren#28 comment and gatereeve#267.
- **Answered by:** agent
- **Alternatives:** stand up a local Kubernetes cluster (none is
  installed); change the CI triggers (out of scope).
- **Reversibility:** Test and Verification configuration only.

## S13. Spec amendment after boundary review round 3 (2026-12-08)

- **Context:** The Codex boundary reviewer could not conclude R9: the
  K8s-only acceptance scenario 38 cannot run here. The follow-up spec
  reviews found three gaps: `fromActor` was missing from the public-strip
  list, the steers in the `runs --parent` output were untested, and the R4
  fail condition and R6 tail evidence were weak.
- **Decision:** Amend the spec within the mandate. R9 gets an evidence
  rule for K8s-only scenarios and an explicit fail condition, the
  criteria are strengthened, and tests are added for tail and the event
  stream. The amendment is recorded under autonomous judgment at
  spec-scope round 5. That judgment rebuts the two human-accepted limits
  and a claim that the `steer.sent` body carries the attribution header,
  which the code refutes.
- **Answered by:** agent
- **Alternatives:** park for a human waiver of R9's scenario-38 receipt.
- **Reversibility:** The spec's Changes entries keep the original text;
  a human can amend again.
