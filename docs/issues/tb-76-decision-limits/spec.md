# Spec - tb-76-decision-limits

**Feature:** tb-76-decision-limits
**Created:** 2026-12-26

## Summary

Define a human-controlled opt-in exercise for Warren #76 with checkable examples before considering operational changes.

## Definition of Done

The global Definition of Done in the software development workflow applies.

## Failure model

The examples use fixed, typed synthetic inputs. Handle missing, conflicting, stale, not-yet-valid, expired, revoked, unknown and spent permission, mismatched subjects, changed text, replay, self-approval and reserved actions. Require human review for uncertainty or disagreement. Treat a governing denial as binding. External identity verification, interpretation of arbitrary text, durable accounting and live delivery are outside the model. Without independent confirmation of those prerequisites the policy stops and refers the matter to the human or governing workflow.

## Acceptance Criteria

- **AC1.** A standalone note separates skill guidance from Warren #28 checks and GateReeve #267 mandate assessment. Human control remains the default and no operational path changes.
- **AC2.** Four worked examples and offline tests show the decider, evidence and permitted next step for exact answer routing, exact clarification, one bounded retry proposal and a scope request.
- **AC3.** The note defines a single-use grant with issuer, subject, action, content, limits, expiry, revocation and audit. Tests distinguish independently confirmed instructions from recommendations and show audit outcomes.
- **AC4.** Negative tests route missing, ambiguous, stale, expired, revoked, uncertain, exhausted, mismatched or self-expanded permission to human review.
- **AC5.** Governing policy takes precedence. Mandatory GateReeve decisions, scope changes, cancellation, redispatch, merges, deployments, releases and new spending remain separate human decisions.

## Rubric

| # | Criterion | Pass | Fail | Evidence |
|---|-----------|------|------|----------|
| R1 | AC1 authority | Note explains the three roles and default. Changes stay in design, test and feature records. | Operational surface changes or roles conflated. | Note and diff |
| R2 | AC2 examples | Four examples name who decides and why. Offline tests distinguish exact routing and clarification from proposal and escalation. | Missing example or proposal treated as execution. | Note and Bun results |
| R3 | AC3 provenance and audit | Subject, bounds and lifecycle documented. Examples record decision provenance, reason and use outcome for matches and refusals. Asserted identities cannot supply confirmation. | Evidence or audit missing or labels authorize. | Note and fixture assertions |
| R4 | AC4 refusal | Negative cases in the failure model require human review without using a grant, including replay and expiry at equality. | Uncertain or changed evidence qualifies. | Bun assertions |
| R5 | AC5 precedence | Reserved actions in AC5 and a governing conflict stay outside opt-in, even with apparent permission. | Coordinator can override a required decision. | Note and negative cases |

## Changes

Initial offline scope.
