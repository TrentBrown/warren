# Decisions - tb-warren-steer

**Feature start:** 2026-12-07

Permanent record of decisions promoted from `scratchpad.md`. The design
decisions D1 to D13, D2a, D3a, D3b, D5a, D6a and D6b are in `interview.md`.

## Human decisions

- **2026-12-08, design review round 6:** Trent chose "Continue
  (Recommended)". The run went on past the round-6 hand-back.
- **2026-12-08, design gate:** Trent chose "Approve design (Recommended)".
  He approved the design with two limits assigned to GateReeve: a
  mislabeled scope change sent to a workload without GateReeve governance,
  and GateReeve dispatch not yet passing `workflowId`. Both are tracked in
  TrentBrown/gatereeve#267.

## Promoted agent decisions

- **S1:** The spec review's repeat of those two limits was settled by
  autonomous judgment that cites the human approval.
- **S3:** Steer events count as Warren lifecycle notices under #27's rule,
  so they wake `wait --parent`. The worker fingerprint also hashes the
  steer count.
- **S4:** The GateReeve follow-up is TrentBrown/gatereeve#267.
- **S5:** Spectators never see the coordinator ID through `steer.sent`'s
  `fromActor`.
- **S7:** Scope-change bodies pass the questions-inbox secret screen
  (422) before a grant request is filed.
