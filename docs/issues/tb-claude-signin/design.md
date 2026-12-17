# Design - tb-claude-signin

## Problem

A fresh Kubernetes worker has no prior sign-in in this scenario. The operator needs to see which trusted thread is waiting and where direct interaction with Claude Code would happen. The existing worker path must stay unchanged.

## Intent

Rehearse a single attended initialization in Warren with synthetic data. A visible offline warning stays on screen throughout. No step can start work.

## Chosen shape

Use a development-only HTML entry beside Warren's UI index, with React, Warren tokens and existing controls. No production route, server handler, provider, worker change or runtime switch. The initial view names a trusted Claude run, fresh pod and UID, shows Awaiting sign-in and offers Sign in or Cancel.

Sign in opens a clearly labeled simulation of a trusted local launcher. Pass only a fresh attempt identity and selected run and pod identity in memory. Show where the operator would confirm the exact target and interact directly with unmodified Claude Code in that pod. No shell, command input, login UI, real helper, navigation, account data, credentials, terminal I/O, storage or application requests. Synthetic controls model outcomes. Only a bounded readiness or failure category and its binding can return. Success ends with a simulated ready indication and no dispatch option.

A pure transition function and synthetic launcher compare the active attempt, run and immutable pod UID against the reply and current fixture target. Reject stale events. Fail the active attempt on wrong or changed target, including same-name replacement, at handoff or on return. Invalidate readiness on replacement or expiry. Require explicit, unambiguous included subscription status. Missing, ambiguous, expired or otherwise unsupported evidence fails closed. Bound waiting for a reply to 60 seconds and readiness to a short synthetic lifetime. Check deadlines on events as well as timers. Cancellation before and during handoff closes the attempt. Closed attempts cannot revive. A new demonstration gets fresh identities and no retained state.

Use deterministic tests for timing, target changes, replays and failures. Exercise the fixture in Chromium on phone and desktop in both themes, including the absence of outgoing application traffic. Verify the standard UI build excludes the prototype. Document the operator steps and outstanding decisions.

## Alternatives considered

A disabled live action puts the mock next to real runs. A static design cannot demonstrate late callbacks. A terminal bridge would put native login material in Warren. The isolated entry avoids these problems.

## Constraints

Use only local synthetic scenarios for the product demonstration. No real login, credential access, worker start, cloud changes, paid fallback, pooling, unrelated providers or deployment. Keep #50 and #51 open.

## Open risks

The fixture supplies no trust proof. Before real use, separately resolve provider eligibility and subscription-only guarantees, a trusted browser-to-helper handoff, direct native interaction, binding to the operator and live worker, lifecycle cleanup and safe cancellation. Unresolved support stops the proposal. Document these boundaries without a workaround.

## Changes

Removed delivery commitments from the product design. The exercise and its product checks run locally with synthetic inputs only.
