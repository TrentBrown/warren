# Spec - tb-playpen-uks

**Feature:** tb-playpen-uks
**Created:** 2026-12-18

## Summary

Give one existing local Warren installation a per-job Kubernetes option for an isolated disposable synthetic worker. Leave both live environments untouched.

## Definition of Done

The global Definition of Done in the software development workflow applies. Include focused offline tests, rendered UI checks, full repository gates, code health, dependency scan, independent review and hosted CI. Deliver a ready unmerged PR with no-automerge and auto-merge disabled. No waivers, live access, private transfers, real jobs, sign-in, image publication, deployment or spend.

## Failure model

One trusted server writer, existing database, trusted private profile, dedicated restricted namespace, trusted nodes, credential readers, immutable images and disposable fixture. Treat input, worker messages, API errors, interrupted creation and stale objects defensively. Reject unsupported requests before submission. Uncertain ownership or loss of configuration must never initiate a replacement, unguarded deletion or local recovery. Surface uncertainty, preserve evidence and document manual investigation. No promise of uninterrupted service or recovery of data after storage loss. Live enforcement and infrastructure qualification remain pending separate approval.

## Acceptance Criteria

- **AC1.** Local remains the default. Allow explicit manual selection on the existing API and operator console for one configured projectless Kubernetes fixture run only. Require a local token-authenticated installation and separate opt-in. Preserve local and legacy global provider behavior and forge. Reject ordinary remote jobs.
- **AC2.** Persist ownership before create, deduplicate concurrent and repeated requests across restart, and exclude local retries, re-dispatch and recovery. Reconcile only the bound pod. Expose phase, progress logs, measured resources when available and honest gaps through existing run history. Route cancellation and cleanup to the same owner. A confirmed terminal pod with no accepted result must produce a durable failed run, even if init failed before the first callback.
- **AC3.** Use explicit authenticated private TLS for restricted Kubernetes calls and an isolated authenticated callback listener. Admit only live matching run inbox and finalize routes. Preserve intent across restart and accept a valid result at most once. Never forward sensitive credentials to a worker beyond the narrow bearer, or to the child.
- **AC4.** Supply separate locked and opt-in worker-only controls. Pin workload, network, storage, image and access restrictions. Leave #54 independent.
- **AC5.** Demonstrate the real init, synthetic worker and receipt in disposable offline tests. Include failure paths, implementation documentation and live qualification checklist.

## Rubric

| # | Criterion | Pass | Fail | Evidence |
|---|-----------|------|------|----------|
| R1 | AC1 per-job dispatch | No remote work by default, explicit API and UI opt-in bounded to a configured ID, no project data or normal spawn side effects, invalid or disabled requests refused, local dispatch still works alongside it | Global switch required, bypass or silent fallback, unsafe override, real repository or model access | Handler, UI and integration tests |
| R2 | AC2 durable routing | Two overlapping identical remote submissions and a restart replay yield one row and one pod create. A confirmed terminal pod without accepted result yields a failed row including init failure. Restart and relock recover ownership, uncertain or mismatched state blocks replacement, ordinary retries and parent dispatch blocked. Durable cancellation and result compete atomically. Delete only owned UID and retry until confirmed absent | Duplicate work, lost ownership, stale object deletion, false cleanup or local takeover | Race, restart, outage, identity and cleanup tests |
| R3 | AC2 observations | Existing run and event surfaces carry persisted phase, allowlisted synthetic progress, available measured CPU and memory and unavailable state. Avoid duplicate progress on replay | No actionable progress, raw secret logs, invented usage or missing state | Event history and telemetry tests |
| R4 | AC3 trust and finalization | Explicit private HTTPS and CA, scoped API identity, isolated listener and separate per-attempt run bearer, exact methods, bounded input, validated intent and result, conditional terminal write before acknowledgment | General API access, ambient credential, wrong run, stale or duplicate result accepted, failure reported as success | Transport, worker, route and callback tests |
| R5 | AC4 policy | Independent locked render denies creation, explicit narrow opening for one non-root pinned pod, no server or DB, minimum access, quota, default deny and callback-only egress without DNS, retained encrypted fixture contract and authenticated node pull requirement | Privileged or provider fallback, broad access, unpinned image or open default | Offline policy and pod tests, runbook and diff |
| R6 | AC5 lifecycle | Real workspace init and #56 worker, two overlapping identical POST /runs requests yield one remote run and one create. While a remote worker is waiting, a normal dispatch reaches the local provider only. Exercise success, failure, cancellation, restart and isolation. After release verify retained claim, exact tracked receipt bytes and unique parent independently. Document staged qualification and recovery | Mock-only proof, private details, unverified receipt or implied live readiness | Disposable integration suite and operator guide |

## Changes

Clarified terminal failure and concurrent submission outcomes after independent review F-01 and F-02.
