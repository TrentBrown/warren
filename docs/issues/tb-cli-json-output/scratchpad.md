# Scratchpad - tb-cli-json-output

Decision notes captured during work. Entries answered by the agent under goal
autonomy carry **Answered by:** agent, the options considered and reversibility.

## D1. Bounded resume guarantee: parked, then answered by Trent (2026-12-07)

**Context:** design review 5 (Codex, round 5 of 6, result
`sha256:1ef4af109d82501d13e8e8a74d3d67d5532f618ceb5aaf3eb9beadd50472320a`)
failed the mandate on the documented bound: a row committed after 16 or more
newer seqs were stored would be missed. No CLI-only design removes it: the
server picks `seq` by reading `max(seq)` and inserting later, outside a
transaction (`maxSeqForRun` then `append`, e.g. `src/runs/steer.ts`), and
`GET /runs/:id/events` filters only by `seq`.
**Options:** (a) settle with autonomous judgment and ship the bound;
(b) park behind a draft PR and ask Trent: accept the bound, or authorize a
server change.
**Agent action:** (b). Parked behind draft PR #24 (goal.park) and asked.
**Answer:** "Accept the bound (Recommended)": amend the guarantee to the
documented 16-event bound, finish the CLI-only work and file the server
seq/dedupe defect as a separate issue.
**Answered by:** human
**Recorded:** `run.continue` with that instruction; the goal grant was
re-recorded with the mandate's goal stating the accepted bound.
**Reversibility:** high.
