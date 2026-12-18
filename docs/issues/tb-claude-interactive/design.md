# Design - tb-claude-interactive

## Problem

The development page in #53 only models a browser reply. The Kubernetes agent normally drains an inbox, prepares the workspace and starts work. Those actions and the later artifact path are inappropriate while a new thread awaits an attended login.

## Intent

Exercise the pre-work boundary for one operator and one fresh Claude worker using offline doubles. Keep direct sign-in with unmodified Claude Code outside Warren. Live use and dispatch through this feature remain disabled.

## Chosen shape

Share a dependency-free in-memory lifecycle between the existing development page and an optional programmatic dependency of the Kubernetes agent entrypoint. With the dependency absent retain the current path. With it present, claim a fresh synthetic worker once, verify the entrypoint run and Claude runtime, and wait before agent preparation, inbox, spawn, logging or finalize. Reject mismatches and reuse. Stop with a nonzero exit even on success. Handle termination signals, timers and resource release. No production caller, configuration or environment activation. Earlier Kubernetes workspace initialization remains outside this offline exercise.

The synthetic worker owns an immutable target, independently changeable observations and one active attempt. Show a fixed operator, run, cluster, namespace, pod, UID, container and expiry on a separate confirmation step. Confirm once to open a simulated launcher. Use an opaque per-attempt identity for correlation. Validate the observed operator and target on actions and ticks including while ready. Reject wrong, stale, duplicate and out-of-order events. A stale callback cannot grant or extend readiness, affect a different worker or revive a closed one. Replacement or loss stops the attempt. Enforce the deadline even on delayed input. Cancellation, deadline, loss, refusal and disposal revoke the handoff and release the double once. A fresh demo gets a different worker.

Only closed synthetic outcomes cross the launcher boundary. Distinguish signed-in alone, eligibility and included capacity with paid fallback excluded. Only the complete synthetic positive case displays readiness. Missing, ambiguous, expired or unsupported proof stops. No credential, arbitrary input, shell, native output, account status payload, storage or application network. The page retains its offline warning and has no work action. Prove these properties with deterministic lifecycle tests, actual entrypoint tests with doubles, and rendered phone and desktop checks including themes, isolation and production exclusion.

## Alternatives considered

A live helper or terminal would cross the trust boundary without evidence or authorization. Keeping state only in the page would leave agent startup untested. A server flag could accidentally expose an unfinished feature.

## Constraints

No live login, cluster, account, spend, credential forwarding, reuse, pooling, API fallback, new harness, deployment, image, manifest or unrelated changes. Keep operational details private. Preserve existing public contracts and defaults.

## Open risks

This model cannot authenticate a person, attest a live pod, prove cleanup after host failure, or guarantee the provider permits and covers a workload. Document the official native flow, missing guarantees, and need for separately approved trusted local interaction, target verification and cleanup. Leave policy and pilot decisions separate.

## Changes

Initial offline worker integration.
