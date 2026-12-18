# Spec - tb-claude-interactive

**Created:** 2026-12-18

## Summary

Let an operator confirm a one-use synthetic Claude sign-in on a fresh simulated worker. Exercise the Kubernetes entrypoint before the agent can start.

## Definition of Done

The global Definition of Done in the software development workflow applies.

## Failure model

One in-process synthetic worker and operator per exercise. Handle wrong or absent run and runtime at entry, repeated claims, changes in observed identity, loss, duplicate and out-of-order actions, stale callbacks across attempts, unsupported synthetic results, cancellation and delayed timers. Use a 60 second deadline from initialization through handoff, then a 30 second readiness lifetime on full synthetic proof. Check at equality and later on actions and ticks. Disposal ends the exercise. A closed worker cannot be reused.

This entrypoint runs after workspace initialization in an actual pod. No actual pod, helper, provider, wire protocol or account participates here. Browser compromise, process crash, hostile code inside the same process and provider policy enforcement are outside the simulation. There is no live interface and no continuation into work. Unsupported proof or lost observation produces a bounded stopped state.

## Acceptance Criteria

- **AC1.** Without the new programmatic opt-in, existing entrypoint behavior remains unchanged. With it, a fresh synthetic worker for the matching Claude run waits before agent setup. Missing or mismatched identity and reuse are rejected. Exit nonzero without touching the registry, inbox, workspace preparation, agent, logs or finalize even with positive evidence.
- **AC2.** The development page displays an offline warning and requires Sign in followed by a distinct confirmation showing operator, run, cluster, namespace, pod name, UID, container and expiry before a simulated direct native interaction. No work action appears.
- **AC3.** The shared lifecycle checks current identity through readiness. Wrong operator or worker fields, replacement under the same name and loss invalidate the attempt. Early, duplicate and stale callbacks cannot open the launcher, grant or extend readiness, change a different worker or revive a closed worker.
- **AC4.** Cancellation including worker termination, refusal, timeout, readiness expiry and disposal release the worker once and revoke pending interaction. Apply the failure model deadlines even on delayed actions. A new demo uses fresh worker and attempt identities.
- **AC5.** Only explicit synthetic authentication with eligible included capacity and paid fallback excluded reaches short simulated readiness. Authentication alone, uncertain or unsupported proof, expired sign-in and possible charges stop the exercise.
- **AC6.** Keep synthetic interaction in memory, with no application traffic, terminal, arbitrary inputs, real login, persisted session, credentials or provider output. Exclude the page from production. Document the exercise and outstanding native trust, cleanup, policy and billing requirements.

## Rubric

Each row passes only when every pass condition and its referenced acceptance criterion hold and no listed failure occurs. Otherwise the row fails. A listed failure overrides a pass.

| # | Criterion | Pass | Fail | Evidence |
|---|---|---|---|---|
| R1 | AC1 worker integration | Default path tests pass, opt-in waits only on matching fresh worker and exits stopped before side effects | Existing regression, invalid admission or work path reached | Entrypoint suite and spies |
| R2 | AC2 interaction | Warning and complete target visible, separate confirmation precedes launcher at 393px and 1440px in both themes | Missing binding, work action or premature result control | Chromium and static render |
| R3 | AC3 identity | Each observed target field checked, stale and replay events rejected through readiness | Lost or replaced worker remains ready or stale reply advances | Deterministic transition tests |
| R4 | AC4 termination | Exact deadlines, termination, cancellation and disposal close and release once, fresh restart isolated | Late success, lingering wait, double release or reusable worker | Clock, signal and restart tests |
| R5 | AC5 eligibility | Complete positive case stops at readiness, other cases refuse | Complete proof refused, login alone or uncertain billing accepted | Outcome tests and rendered states |
| R6 | AC6 isolation | Synthetic only, production excludes page, guide names limitations and future checks | Live transport, sensitive surface, missing prerequisite or production exposure | Browser traffic and build assertions, source and guide |

## Changes

Initial criteria for the offline lifecycle.
