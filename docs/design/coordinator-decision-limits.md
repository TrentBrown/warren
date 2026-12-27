# What a coordinator can decide

**Kind:** proposal
**Design state:** proposed
**Delivery:** unscheduled
**Arrived:** 2026-12-26

Offline proposal for [#76](https://github.com/TrentBrown/warren/issues/76), part of the [coordinator trial plan](https://github.com/TrentBrown/warren/issues/21#issuecomment-8076631120). Nothing here enables a feature or grants permission.

The human still decides each answer, cancellation and redispatch. The
[coordinator skill](../../plugins/codex/warren-coordinator/skills/coordinator/SKILL.md)
requires an instruction for that exact step and the person's exact words.
Without an opt-in, keep that process. With one, the exercise below lets a
coordinator identify an exact match or draft a recommendation for review.
**No result sends a message, answers a question, or starts work.** A future
change to that boundary needs separate review and human authorization.

## Who can establish what?

- The skill guides the coordinator to inspect the current question, preserve
  wording, explain uncertainty and ask. It cannot authenticate its own user.
- Warren enforces the [steering contract](steering-authority.md) from
  [#28](https://github.com/TrentBrown/warren/issues/28). It checks coordinator
  membership, applicable workflow tags and question eligibility. It records
  attribution and disposition. The shared token authenticates an operator.
  A coordinator ID, label, `fromActor`, claimed role or answer stored in the
  [questions inbox](questions-inbox.md) cannot prove which person decided.
  A delivered steer proves neither controller consumption nor authorization.
- The governing workflow controls its mandate, required decisions and recovery.
  For GateReeve, use the [mandate check](https://github.com/TrentBrown/gatereeve/issues/267)
  even for a message labeled guidance or answer. Warren cannot judge that
  meaning. The stricter rule wins. A denial blocks the step. Missing evidence
  or unclear meaning requires human review through the governing process.

A coordinator cannot grant, extend, transfer, renew or replenish its own
permission. Mandatory GateReeve decisions (including park answers), scope
changes, cancellation, redispatch, merges, deployments, releases and new
spending each need a separate human decision through the applicable controls.
A human decision does not waive those controls or give the coordinator the
right to execute it.

## Four independent examples

Each starts with a fresh scenario in project `demo`, coordinator `C1`,
run `R1`, workflow `W1`, mandate revision 3. The human reviewer has checked
the current records independently. The examples use invented data.

| Situation | Evidence and decision | Coordinator's next step |
|---|---|---|
| Route an answer | The human chose option `local` with the words “Use the local fixture.” and expressly instructed relay to open ordinary question Q7 revision 2. Check the options, answer and destination against that instruction. | Identify an exact route. Leave actual submission to the existing human-directed question path. A steer is no substitute for answering the controller's question. |
| Clarify the brief | The human explicitly asked for the approved line “Read only the fixture.” to be repeated for task T4 revision 1. It still applies. | Quote only that line. If the worker needs a new interpretation, ask the human. |
| Propose a retry | Check F9 revision 1 records a transient failure. The person invited one proposal for the same offline check, unchanged inputs, at most 30 seconds, within the existing budget and with zero added spend. | Recommend one retry to the human. The agent authored the recommendation. The human still decides whether to retry, even when the proposal fits. |
| Request wider scope | Task T4 now needs a live service outside the approved fixture. Record the difference and why it matters. | Ask the human for a separate scope decision. Warren refuses a declared scope-change steer and files a grant request. A positive reply still requires independent evidence and the controller's authorized new dispatch or governing amendment. Do not resend as guidance. |

## Check a proposed match

1. Start from a record controlled by the human or governing authority outside
   the coordinator's writable context. Independently confirm the authorized
   person's identity and exact instruction, for example by direct confirmation
   with that person through a trusted channel. Keep a protected reference to
   the original. Distinguish the person's invitation to propose from their
   actual decision. A recommendation, copied transcript or asserted sender
   alone supplies neither. If no independent source is available, stop.
2. Require one explicit grant ID and revision for one named coordinator,
   project, run, workflow (or explicitly confirmed absence for ordinary work),
   mandate revision, question or task ID and revision. Bind one action and
   exact payload, including option and wording or retry limits. Check the
   current record, eligibility and governing policy again. Do not infer
   an absent workflow from a missing tag. Reject ambiguity, competing grants,
   superseded instructions, changed options, a closed question or a new run.
3. Use a trusted clock and an inclusive start and exclusive expiry. In the
   examples the window is UTC 10:00 through **before** 10:10 on 2030-01-01.
   Require an affirmative current check that the issuer has not revoked the
   grant. The issuer can revoke immediately by ID and revision. Stop on
   revocation, unavailable state, expiry or loss of scope, including for
   queued work. Renewal needs a fresh human record.
4. Allow one matching use total across sessions. An authoritative controller
   would have to recheck these conditions and reserve the use with the audit
   write atomically before acting. Pin an attempt ID, reject replay, and
   reconcile an uncertain outcome with the human before proceeding. A crash
   or failed delivery cannot restore the allowance. Revocation stops further
   use and cannot undo a completed action.

## Audit a decision

For each attempt, including a refusal, retain the time and attempt ID,
subject and revisions, requested action and payload reference, asserted
sender separately from verified issuer and instruction reference, grant
ID and revision or absence, policy result, time and revocation checks,
use count before and after, outcome and reason. Record who authored a
proposal separately from who decided. Append later revocations, governing
decisions and delivery or consumption receipts as separate linked events.
Keep records access-controlled and append-only. Omit secrets and private
message bodies from shared reports. If the record cannot be made, stop.

For example, at 10:05 a match for Q7 would record the human instruction
reference and a simulated use from 0 to 1. A repeat at 10:06 records
“spent”, 1 to 1, and human review. Neither record is proof of delivery.

Run `bun test ./docs/design/coordinator-decision-limits.test.ts` from the
repository root. The [examples](coordinator-decision-limits.test.ts) use
closed fixtures and a fixed clock. They assume the separate human records,
current subject, classification and ledger observations have been checked
independently. They cannot verify people, classify arbitrary prose, persist
audit records, serialize concurrent requests or authorize a live operation.
