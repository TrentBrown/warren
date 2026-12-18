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
- **AC2.** Prepare tracked source and a shared local fixture for control and standard init. Require 4 distinct immutable image digests and bind the external synthetic worker through WARREN_K8S_AGENT_IMAGE, with in-cluster callbacks and no provider fallback.
- **AC3.** Isolate control, database and runs by default deny policies, narrow allow rules and scoped accounts. Require token auth, loopback-only operator access, private API routing no provider or shared OAuth credentials and zero allowed Secrets in the run namespace including pull secrets.
- **AC4.** Use fresh separately retained encrypted storage for Warren and PostgreSQL, required secrets and a non-superuser app role. Document coordinated backup and isolated restore.
- **AC5.** Block run pod creation at Kubernetes by default. Explicit opt-in allows at most 1 synthetic pod with hard resource, identity and workload restrictions. Keep 3 Warren caps positive at one.
- **AC6.** Prove the offline integration with production pod construction and workspace init. Document preflight, negative probes, stop, relock and recovery.

## Rubric

| # | Criterion | Pass | Fail | Evidence |
|---|-----------|------|------|----------|
| R1 | AC1 isolated render | Fixed 2/2/2 workers, no scaling or public entry, locked default, bad input rejected | Open default, unsafe output, live dependency or pilot change | CLI tests, fixture and diff |
| R2 | AC2 image preparation | Tracked build inputs, shared local fixture, 4 unique digest pins, exact synthetic and init bindings and service callback | Ambient source, mutable or missing role, wrong image, provider fallback or external clone | Preparation and pod tests |
| R3 | AC3 private access | Only scoped in-cluster paths, restricted pods, narrow RBAC, token and loopback procedure, no usable provider secrets and hard zero Secret quota for runs | Broad reachability, public mode, run token mount or run Secret creation allowed | Policy tests and runbook |
| R4 | AC4 state | Two distinct encrypted-class RWO claims with retention prerequisites, required Postgres and token secrets, app owner and recovery drill | Reuse, optional DB, admin app login or missing encryption and recovery checks | Render tests and runbook |
| R5 | AC5 hard stages | Locked creation rights and zero quota, explicit one-pod quota with CPU, memory and ephemeral ceilings, deny wrong identity, image, command and unsafe env or mounts, Warren queue, pending and project caps each equal to 1 | Extra or unrestricted pods possible under profile or application cap other than 1 | Stage and policy tests |
| R6 | AC6 rehearsal | Warren-built pod and local init exercise expected contract, deployment instructions cover staged negative tests, lock rollback, external dependencies and evidence limits | Only copied pod shape, live operation required for rehearsal or missing safeguards | Offline test output and runbook |

## Changes

Initial criteria.
