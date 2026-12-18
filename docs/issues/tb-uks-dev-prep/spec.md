# Spec - tb-uks-dev-prep

**Feature:** tb-uks-dev-prep
**Created:** 2026-12-18

## Summary

Prepare an independent private UKS development profile and a bounded synthetic workload path offline.

## Definition of Done

The global Definition of Done in the software development workflow applies. Keep the PR draft until qualified. Apply and verify no-automerge before ready. No CI waivers, merge or auto-merge. No live action, deployment, provider access, credentials, dispatch, Playpen change, spending or image publication. Preserve existing pilots, runtime, sign-in and worker code. Keep operational details private.

## Failure model

Handle a trusted checkout with installed Bun and Git, a fixed synthetic fixture and explicit operator inputs. Reject unknown options, missing or invalid settings, unsafe image formats and unintended stage changes with a clear error and no usable partial render. Assume trusted cluster administrators, verified node pulls, reviewed image provenance and fresh dedicated namespaces. Do not infer those facts from a digest or name. Stop before rollout on missing proof, drift, policy rejection or failed recovery tests. UKS access, encryption, live admission, backups, image builds and end-to-end callbacks require later authorization. Offline checks cover manifests, prepared inputs and Warren wiring only.

## Acceptance Criteria

- **AC1.** Offline helpers produce a separate two-worker UKS example and locked deployment by default, with no autoscaler or public service. Invalid invocations fail closed.
- **AC2.** Prepare tracked source and a deterministic immutable control seed matching the standard init base. Require 4 distinct immutable image digests and bind the external synthetic worker through WARREN_K8S_AGENT_IMAGE, with in-cluster callbacks and no provider fallback.
- **AC3.** Isolate control, database and runs by default deny policies, narrow allow rules and scoped accounts. Require token auth, loopback-only operator access, private API routing no provider or shared OAuth credentials and zero allowed Secrets in the run namespace including pull secrets.
- **AC4.** Use fresh separately retained encrypted storage for Warren and PostgreSQL, required secrets and a non-superuser app role. Document coordinated backup and isolated restore.
- **AC5.** Block run pod creation at Kubernetes by default. Explicit opt-in grants Warren creation and admits 1 compliant synthetic pod at a time with hard resource, identity and workload restrictions. Keep 3 Warren caps positive at one.
- **AC6.** Prove the offline integration with production pod construction and workspace init. Document preflight, negative probes, stop, relock and recovery.
- **AC7.** One persistent bare origin at /fixtures/warren.git serves init and independent worker clones. Require main to track root synthetic-mode containing success plus LF and bare synthetic-worker/enabled containing disposable plus LF, UID 1000, no split, default runtime ID, matching local fetch and push paths, atomic run claims and receipt persistence. Use a single encrypted retained run-only RWO volume across sequential attempts. Disable automated PRs. Limit use to manual synthetic success with no dependency on control reading pushed refs. Fail closed without verified sequential storage, mutation and independent verification after release of the retained directory claim for this run ID, the exact receipt and its sole commit parent matching the immutable main SHA. Read the tracked root file `synthetic-receipt.txt` from the pushed run branch of the retained bare repository. Compare the raw bytes against UTF-8 `completed` followed by one ASCII space, the actual run ID from Warren and exactly one LF, with no other bytes.

## Rubric

| # | Criterion | Pass | Fail | Evidence |
|---|-----------|------|------|----------|
| R1 | AC1 isolated render | Fixed 2/2/2 workers, no scaling or public entry, locked default, bad input rejected | Open default, unsafe output, live dependency or pilot change | CLI tests, fixture and diff |
| R2 | AC2 image preparation | Tracked build inputs, matching immutable control seed, 4 unique digest pins, exact synthetic and init bindings and service callback | Ambient source, mutable or missing role, wrong image, provider fallback or external clone | Preparation and pod tests |
| R3 | AC3 private access | Only scoped in-cluster paths, restricted pods, narrow RBAC, token and loopback procedure, no usable provider secrets and hard zero Secret quota for runs | Broad reachability, public mode, run token mount or run Secret creation allowed | Policy tests and runbook |
| R4 | AC4 state | Two distinct encrypted-class retained RWO data claims plus a dedicated encrypted-class retained run-only RWO fixture, require verified encryption and Retain reclaim policy on all three actual volumes before use, required Postgres and token secrets, app owner and recovery drill | Volume lacking encryption or Retain proof, reuse, optional DB, admin app login or missing encryption and recovery checks | Render tests and runbook |
| R5 | AC5 hard stages | Locked creation rights and zero quota, explicit Warren pod create permission plus admission of one compliant Warren-built pod and one-pod quota with CPU, memory and ephemeral ceilings, deny wrong identity, image, command and unsafe env or mounts, Warren queue, pending and project caps each equal to 1 | Missing enabled create permission, compliant pod denied, extra or unrestricted pods possible under profile or application cap other than 1 | Stage and policy tests |
| R6 | AC6 rehearsal | Warren-built pod and local init exercise expected contract, deployment instructions cover staged negative tests, lock rollback, external dependencies and evidence limits | Only copied pod shape, live operation required for rehearsal or missing safeguards | Offline test output and runbook |
| R7 | AC7 shared fixture | Scoped mutation and admission enforce the shared mount and absolute origin, explicit opt-in requires storage confirmation, two standard-init clones read tracked synthetic-mode exactly success plus LF, observe the exact disposable marker, share claims and local receipts as documented. Prove the control seed has matching main but no pushed branch, production finalize and reap succeed with one commit and unknown control diff facts, and after release and workspace removal independently verify the persistent claim directory for this run ID, exact matching receipt and sole parent matching the immutable main SHA | Per-pod origin, incompatible identity, weak mount checks, wrong or missing mode or marker, duplicate claim succeeds, control needs the run ref, PRs enabled, or missing or mismatched post-release claim, receipt or parent | Offline fixture, mutation and policy tests plus live preflight checklist |

## Changes

Shared-origin amendment adds AC7 and R7 after worker contract confirmation. Existing controls remain required.

Sequential storage amendment replaces cross-namespace sharing with one run-only retained RWO fixture, a matching control seed and explicit proof of finalize, reap and receipt behavior.
