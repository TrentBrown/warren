# Spec - tb-claude-signin

**Created:** 2026-12-17

## Summary

Rehearse a single trusted Claude thread waiting for direct sign-in on a fresh Kubernetes worker. Simulated readiness ends the exercise.

## Definition of Done

The global Definition of Done in the software development workflow applies. Include Warren's local UI checks.

## Failure model

Handled conditions include one in-memory fixture per page, one active attempt, out-of-order, duplicate and delayed actions, wrong run or pod, target replacement before, during and after handoff, missing or ambiguous subscription evidence, expired login, cancellation and deadline races. Check time at each action and on timer delivery, including delayed browser ticks. The handoff times out at 60 seconds from Sign in. Simulated readiness expires at 30 seconds from success.

Outside this model there is no external event or target input. Unsupported simulated subscription results yield a clear refusal. The page explicitly disclaims live use. Closing or reloading discards the demonstration. A compromised browser, real account and real worker are outside this exercise.

## Acceptance Criteria

- **AC1.** A separate development entry shows a persistent offline warning, named trusted Claude run, fresh Kubernetes pod and UID, Awaiting sign-in, Sign in and Cancel. The normal app and production entry exclude the demonstration.
- **AC2.** Sign in shows a simulated trusted local launcher with the selected target and explains direct interaction with unmodified Claude Code there. Only a matching current attempt with definite included subscription evidence can reach simulated readiness. No action can start work.
- **AC3.** Reject wrong run or pod identity and invalidate the attempt on replacement, including same-name pod UID changes. Stale, early, duplicate and late replies cannot advance or revive state. Restart requires fresh identities.
- **AC4.** Show bounded failure or cancellation states for missing, ambiguous, unsupported or expired evidence, cancellation before or during handoff, handoff timeout and readiness expiry. Deadline checks include equality.
- **AC5.** The fixture uses synthetic in-memory data only. No login artifacts, account details, terminal, arbitrary input, external integration, application requests, persistence, paid fallback or credential relay. The operator guide explains offline use, direct native interaction, unresolved helper trust and provider eligibility and why real use remains blocked.

## Rubric

| # | Criterion | Pass | Fail | Evidence |
|---|-----------|------|------|----------|
| R1 | AC1 entry and isolation | Named target, warning and actions render at 393px and 1440px in light and dark, production excludes the entry | Missing context, overflow or normal route changed | Chromium, production build and source |
| R2 | AC2 direct interaction model | Bound launcher and included-only success stop at simulated readiness | Unbound success, unclear handoff or work action | Component and transition tests plus Chromium |
| R3 | AC3 identity and ordering | Mismatches and replacements fail closed across phases, stale actions leave fresh attempts intact | Replayed success, retained readiness or reused target | Deterministic state tests |
| R4 | AC4 refusal and time | Each listed failure and both cancellations close the attempt, deadlines apply even before delayed ticks | Missing outcome, revival or late readiness | Clock and outcome tests and rendered refusal |
| R5 | AC5 offline boundary | Only synthetic target, correlation and status cross the simulation, no application traffic, guide covers prerequisites and stops | Real integration, sensitive surface, paid route or missing prerequisite | Source, browser traffic assertions and guide |

## Changes

Initial offline criteria.
