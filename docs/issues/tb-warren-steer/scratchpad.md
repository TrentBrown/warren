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
