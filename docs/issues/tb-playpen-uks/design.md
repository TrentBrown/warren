# Design - tb-playpen-uks

**Status:** Approval recorded by GateReeve.

## Problem

The server selects one provider at boot. The existing Kubernetes path assumes service DNS and in-memory finalization. Normal dispatch refreshes real repositories and can mint credentials before pod creation. Neither a global switch nor a second control plane fits per-job isolation.

## Intent

Keep the server, console, database, forge, history and local engine on Playpen. Add an explicit per-job Kubernetes selection for the disposable synthetic workload from #56. Prove simultaneous local routing and remote lifecycle offline. No general remote agent execution. Preserve the separate locked #54 profile.

## Chosen shape

- Configuration absent means no listener, client or dispatch. A validated private profile on a token-authenticated local installation permits recovery. A separate explicit admission setting permits one operator-selected run ID for a projectless synthetic row (project deletion must never cascade to the ownership record). The UI offers the synthetic choice separately from the normal form. POST /runs validates placement before any normal dispatch side effects. Omission preserves the existing default. Refuse all other remote parameters, including prompts and overrides. No project content leaves the host.
- Insert a queued runs row under the preassigned unique ID with dedicated worker ownership, immutable profile fingerprint, attempt, branch and base before submitting a deterministic pod once. A duplicate sees this row or a conflict. No generic sandbox run handle. Exclude these rows from local recovery, watchdog, retry, steering and re-dispatch. Keep history, status, cancellation and event streams on the usual surfaces. Reject children that could silently cross to local. Only new, independently authorized IDs after reconciliation can do new work.
- One bounded background poller reconciles the configured run, including after restart and admission lock. Validate profile, pod identity and observed UID before trusting status or deleting. Pin UID on first authenticated observation. Avoid create on recovery. Missing, mismatched, unavailable or uncertain state remains visible and blocks replacement. A confirmed terminal pod without accepted result fails closed. Check for unfinished previous work before admission. A durable cancellation decision competes with result acceptance and stops work via UID-preconditioned deletion. Retry cleanup until confirmed gone and mark reaped only then. Preserve the retained fixture. Document recovery for ambiguous absence and configuration loss.
- Persist bounded allowlisted worker log events, pod phase and optional measured CPU and memory from scoped API reads in the existing event history, with broker delivery and replay suppression. Expose unavailable telemetry honestly. Never forward raw API errors, secrets, arbitrary log bodies or host metadata.
- Use explicit external Kubernetes HTTPS with restricted identity and CA, no ambient kubeconfig, redirects or proxy. Separate private HTTPS listener on the same server process with a separate signing secret. Only exact run-bound inbox (empty), finalize-intent and finalize-result routes. Verify run, profile, liveness, attempt and authenticated worker. No generic router, credential mint, salvage, console or steering. Use standard in-pod finalize wire and real Git push to the fixture. Bind stable intent to exit status across restart. Commit result exactly once through a guarded database transition before acknowledgement. Failure, cancellation or invalid evidence cannot produce success. Distinguish reported completion from independent detached proof.
- Generate a separate worker-only locked policy profile and matching minimal Pod. No server, database, ingress or service. Require explicit unlock, dedicated namespace, restricted admission, least privilege RBAC and quotas, exact non-root workloads, immutable private image digests, no Kubernetes token volumes, Secret references or credentials except the one run bearer below, default deny with only the literal callback destination, no DNS. Require authenticated node pulls proven separately. Pin standard workspace init and synthetic worker commands. Use emptyDir checkout, dedicated retained encrypted RWO fixture mounted read-only to init and writable to worker. Require marked disposable bare origin, fixed main SHA, one durable claim and matching receipt. No live deployment or publication.
- The only worker credential is WARREN_API_TOKEN delivered as a literal env entry solely to the trusted synthetic entrypoint via the authenticated Kubernetes API. Use wrs1 HMAC with a separate server-only key derived for that profile and attempt, never the operator key. Authenticate only the bound live run on the dedicated listener. The pod also receives the public callback CA and verifies the private IP SAN. No credential to init or the child. Require trusted pod readers, admission infrastructure, nodes and redacted audit logs. Reject the bearer on the general server. No run-specific value belongs in the rendered policy.
- Exercise routes, policy generation, authenticated TLS, failure paths, restart, cancellation and idempotence with disposable fixtures and substituted Kubernetes transport. Run the actual init and #56 worker. Remove the workspace and independently check the retained claim, exact receipt bytes and sole parent. Include UI checks, all repository gates, code health, dependency scan, hosted CI and paired independent review.

## Alternatives considered

A provider multiplexor around the general pipeline still inherits project refresh, credentials, automatic recovery and downstream forge actions. The bounded synthetic job instead has an explicit owner inside the same server, reusing run storage, event transport, workspace init and worker finalize. A relay would introduce another deployed service. Keep the direct design blocked for live use until proved.

## Constraints

Offline only. No live access, provisioning, transfers of private data, spending, real jobs, sign-in, deployment, image publication or merge. Deliver through a reviewed ready unmerged PR with no-automerge and auto-merge off. No private operational values. Keep ordinary local and legacy global runtime behavior.

## Open risks

Assume one server writer, trusted operator, dedicated namespace and trusted immutable images. Production needs separate route, certificate, RBAC and admission tests, cold pulls on every node, denial probes, measured resource availability, storage encryption, detach, inspection and recovery proof. A missing pod after an ambiguous create needs investigation. No inference of safety from offline results.

## Changes

Clarified the worker credential exception after independent review D-01. Use projectless rows to preserve durable grants.
