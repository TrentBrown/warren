# Design - tb-uks-dev-prep

**Status:** GateReeve records approval against this revision.

## Problem

The existing UKS pilot permits scaling, mounts credentials and expects external Git. Warren's zero caps disable checks. The pod builder can override images and emits optional provider and OAuth Secret references. We need a private, isolated development rehearsal that cannot accidentally turn into a real provider job.

## Intent

Prepare and verify deployment inputs offline. Preserve the existing paths. No cluster or account calls, deployment, dispatch, spending, publication of images, sign-in or runtime changes. Delivery stops at a reviewed unmerged PR or documented park.

## Chosen shape

- Add a separate Bun renderer under scripts/uks and image preparation under deploy/upcloud. Consume only validated explicit inputs. Emit a fixed single group with min, initial and max two for the existing UKS module, no add-ons. Require an observed two-worker cluster and no autoscaler before rollout and after drift because the module ignores later count changes. Restrict the management endpoint and worker firewalls. Expose only ClusterIP services and authenticated loopback access via authorized port-forward.
- Prepare local build contexts from reviewed tracked source, with no live builder, push, credentials or ambient files. Derive control and standard workspace-init images with the same tiny Git fixture and system rewrite for fake://synthetic/fixture. Use fake forge. Pin separate verified sha256 references for those roles, Postgres 17 and the external synthetic worker. Reject missing, ambiguous or malformed input. Digest syntax cannot prove provenance. Require independent image inspection, smoke tests and node pull access before rollout. Set WARREN_K8S_AGENT_IMAGE to the synthetic digest, WARREN_K8S_INIT_IMAGE to the prepared standard init digest and the callback variables to the in-cluster Warren Service. No provider-capable fallback.
- Create dedicated restricted control and run namespaces, default-deny policies with only necessary DNS, Warren-to-API, Warren-to-Postgres and run-to-Warren callback paths. Require network enforcement and private endpoint verification. One non-root Warren with required token and PostgreSQL connection, one non-root Postgres with separate bootstrap and application passwords. Reference out-of-band fresh secrets. Require encrypted retained RWO storage for each, guard against reuse, coordinate offline backup, restore and rollback in a fresh isolated environment.
- Lock first with no run pod create right and zero Kubernetes pod quota. Deny Secrets in the run namespace, including pull credentials. Keep Warren queue, pending and project caps at one. Install namespace-scoped rules and validating admission (Kubernetes v1 API, Deny and Fail) before opening. Limit to the Warren identity, one standard init and one synthetic container, immutable digests and commands, approved fixture, scoped callback contract, safe volumes, no alternate execution or provider env injection. Disable UID splitting only here for restricted non-root synthetic pods. Treat absent optional Secret refs as inert. Limit compute and ephemeral resources, and enforce one pod including terminating objects via object count quota. Open only with an explicit separate render changing quota and creation permission after negative admission probes. Relock before drain. No automatic apply.
- Test malformed inputs, both stages and isolation offline, including the actual Warren pod builder, fixture clone with standard init, policy expectations and prohibited paths. Document additional live checks as prerequisites, including enforcement, resource drift, data recovery and synthetic integration. Provide no live proof claim.

## Alternatives considered

Overlay inheritance would need to remove ingress, broad network rules and optional credentials. A separate allowlisted profile avoids that drift. A remote mirror adds network and authentication requirements. A dedicated fixture suffices for synthetic work.

## Constraints

No real operational values in source or PR. Preserve agent runtime, worker implementation, sign-in, Playpen and existing deployment behavior. Separate authorization is needed for live use. Keep the PR draft until qualified, apply no-automerge before ready and verify it. No CI waivers, merge or auto-merge.

## Open risks

The worker image, API endpoint routing, admission policy support, storage encryption, registry trust and CNI enforcement require independent confirmation. Refuse rollout if uncertain. Quotas prevent concurrency, not successive runs or termination of existing pods. Administrators and node security are trust boundaries.

## Changes

Initial design.

### Shared worker fixture amendment

The confirmed worker contract supersedes the per-image Git fixture in Chosen shape and interview D3. Require a dedicated encrypted, retained POSIX share with atomic mkdir and rename, mounted at /fixtures via prebound RWX claims in the two isolated namespaces. Prepare a single marked bare warren.git on it once as UID 1000. Main tracks synthetic-mode containing success plus LF. The bare synthetic-worker/enabled file contains disposable plus LF. Control resolves fake://synthetic/fixture locally. Use a fail-closed, run-namespace-only v1 MutatingAdmissionPolicy to set the standard init origin to /fixtures/warren.git and mount the fixture read-only for init and writable for the worker. Validate the resulting pod independently. Retain fresh emptyDir workspaces, no network expansion, no credentials, no UID split and the worker's default runtime ID. Require verified storage identity, permissions and admission support before explicit opt-in. Missing support leaves the profile locked. Exercise two offline clones, atomic claims and local receipt visibility. Include this share in backup and rollback.

### Sequential run storage amendment

Supersede the dual RWX mounts in the previous amendment and D5. Use one dedicated encrypted retained RWO claim in the run namespace at the same path for all attempts. Only the standard init (read-only) and agent (writable) mount it. Keep the quota, mutation, validating policy and claim contract. Confirm exclusive detach before reattachment, independent read-only verification or restore. No new service, network or privileges.

The control image instead carries an immutable, unmarked main seed with identical deterministic history and resolves the fake project URL locally. Disable automatic PRs. Allow only the simple manual synthetic success case with no plans, mirror inputs, governed delivery, preview or downstream branch consumers. In-pod finalize pushes locally and reports back. The control fetch for optional outcome facts cannot see that branch. Verify successful reap with measured commit count and unknown base SHA and diff totals, then require independent verification of the retained claim, receipt and parent after release. Lock on any missing proof, including seed identity, encrypted retained volume, supported admission, ability to seed and inspect storage safely, or any need for control access to run refs.

### Independent receipt verification

Follow the confirmed synthetic worker contract. Read the tracked root file `synthetic-receipt.txt` from the pushed branch after release. Expect exactly UTF-8 `completed`, one ASCII space, the actual Warren run ID and a single LF. Compare raw bytes without trimming. Check the run directory and sole parent against independent Warren and immutable seed evidence. Exercise positive and negative cases per R7.
