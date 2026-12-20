# Design - tb-relay-image-pull

**Status:** Approval tracked in the GateReeve journal.

## Problem

The offline relay renderer in scripts/uks/remote/relay.ts cannot select a namespace-local registry reader for its two private transport images. Supplying a default grant could reach unrelated Pods, including workers whose admission policy forbids imagePullSecrets.

## Intent

Render a reviewable, optional reference without granting access or activating anything. Provide operator guidance for later approval, rotation, failure and node-specific qualification. Keep operational evidence private and synthetic examples reproducible.

## Chosen shape

Extend only the strict relay input with optional pullSecret, an exact choice between relay-pull-a and relay-pull-b. These two reserved, mutually exclusive names allow immutable replacement without selecting arbitrary Secrets, including relay-ssh or relay-enrollment. For opt-in require a common registry and parent path for the two role-specific, distinct digest references. Ownership, exact digest and reader scope remain independent approval checks. Preserve omission and existing raw JSON ambiguity checks. Reject unrecognized inputs without reflecting rejected data through the CLI.

Only the stopped relay Deployment template receives imagePullSecrets with one local name. Keep both Always policies, tokenless accounts and Pod, containers, volumes, default deny, client, worker and admission unchanged. Generate no Secret, service account grant or quota change. Diff the entire List against omission and test malformed input, exposed names, widened grants and worker isolation with synthetic data. Check schema offline. No new dependencies.

Document the distinction between the generic List and the separate locked rehearsal. Keep zero Pods, Secrets and claims as baseline. Propose a separately approved relay Secret ceiling of one for staging only. Count overlap, transport Secrets, and a single disposable probe Pod independently. Keep the Deployment at zero through probe tests. Restrict direct and indirect Secret access including workload mutation and debug paths. Require a short-lived, dedicated two-package reader, secure delivery, renewal owner, revocation checks and restoration of zero quotas. Include four independently attributable cold pulls with denial controls across two nodes in a future test plan.

## Alternatives considered

Node credentials and ServiceAccount defaults expand access. An arbitrary Secret name can alias transport identities. In-place credential mutation complicates attribution. A published site overlay would expose operational data. Keep the approval packet and site checks outside the repository and all review inputs.

## Constraints

Only generic renderer, tests and operator guidance ship. No live operations, enrollment, deployment, funding, merge, worker privileges, networking, runtime or dispatch changes. Use a protected draft with auto-merge off until ready for human review.

## Open risks

A reference proves neither Secret availability nor reader exclusivity. Admission changes, privileged writers, cache, fallback credentials and unavailable audit records can invalidate a live result. Require independent checks and stop on ambiguity. Offline checks do not qualify the images, infrastructure or rollout.

## Changes

Initial design.
