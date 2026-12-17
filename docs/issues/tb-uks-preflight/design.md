# Design - tb-uks-preflight

**Feature:** tb-uks-preflight
**Created:** 2026-12-16

## Problem

Warren's offline checks and earlier Chicago experiment do not establish deployment readiness on the intended account today.

## Intent

Produce a reviewed operator preflight record for Warren revision a9a3e238c2e3f93d4dd4320eec43de6f8c8d7477. Use the existing pilot tools without changing application or cluster behavior. Full rigor, goal autonomy, no provisioning.

## Chosen shape

- Use a clean Git archive of the pinned merged source. Build the server, agent and workspace-init for linux/amd64, exercise them as non-root without network and check all final filesystems with the repository's credential filename scan. Keep the scan's limits explicit. Use unique local tags and remove only these tags. Leave shared caches untouched.
- Check public UKS support, pilot network and resource assumptions and current prices. Distinguish published rates, modeled costs, earlier measurements and direct observations. Use read-only account inventory to validate capacity and current usage where authorized. No cloud writes or cluster contact.
- Verify the active encrypted mount and intended backing store first. Only then stage private inputs, including drafts, outside the checkout. Run prepare and check with real settings only once confirmed. Require a dedicated state path, ownership, backup and restore plan, budget and stop time. Keep credentials out of version control, arguments, logs and reviewers' inputs. Do not certify missing data or use a mock to satisfy an external check.
- Check exact full-SHA GHCR tags. Use an explicit scoped writer only to publish missing, scanned artifacts once namespace, access, visibility and absence are confirmed. No existing tag replacement, package permission changes or unrelated release workflow. Use separate pull access to verify all three manifests and anonymous denials for both workers. The server may be public. Compare verified digests. If publication is blocked, continue independent checks and record the blocker.
- Provide a dated sanitized decision record in the feature folder. Separate verified results, assumptions, blockers, owner actions, approval and teardown conditions. For credential or other external blockers, park the goal with a draft PR and the next decision. Require both independent reviewers, passing checks and the published summary before a ready, unmerged PR.

### Publication integrity

Require a single writer for the three tags. Confirm exclusive control with the namespace owner for the publish window, including automation, before taking a final authenticated existence check through post-push readback. If exclusivity cannot be established, do not push. Only authenticated evidence of a missing manifest under verified package access permits a write. Investigate ambiguous denials. No blind retries.

Obtain an immutable reference for each proposed manifest, binding the exact bytes, config and platform to the retained local scan and smoke results on the reviewed source. Only publish these tested artifacts, with no rebuild or format conversion between digest verification and upload. Verify registry digest and platform by independent authenticated readback. An existing tag must match that trusted evidence or have equivalent trusted provenance and fresh scan and smoke checks of those exact bytes. Otherwise leave it untouched and block. A disposable smoke receipt by itself cannot qualify any remote artifact. Do not treat a denied anonymous request as evidence of absence.

## Alternatives considered

The stock publish helper defaults to short tags and globally prunes caches. A mock-only plan cannot attest inventory, and an actual deployment exceeds the grant. Keep real operator inputs external and use offline tooling to check the template independently.

## Constraints

The pilot is us-chi1 dev-md, two initial workers, scaling range two to three. No infrastructure creation, state mutation, live jobs, registry login persistence, data deletion, deployment or merge. Use authorized credential channels only. Trust a named operator for ownership and private recovery decisions. Respect the other coordinator's checkout.

## Open risks

Registry or account access can be unavailable. Anonymous denials are inconclusive about existence. Storage defaults, capacity and billing can change. Actual kubelet pulls, scheduling, recovery and scale-down are later exercises. A positive preflight still requires fresh provisioning approval.

## Changes

Clarified digest binding, repeat runs and the exclusive writer requirement following independent design assessment.

On 17 December 2026 the operator authorized resumption on the merged Starter release. Keep prior evidence historical. Require a fresh profile, kit and image checks against this exact revision. Use one STARTER-4xCPU-8GB group, two initial workers and bounds 2–3. Confirm eligibility, bundled disk and IP pricing, physical and schedulable storage headroom including other uses, upgrade cache, eviction margin and effective run storage before a go. Missing evidence blocks a go.

### Operator storage amendment · 17 December 2026

Use a private encrypted working directory and encrypt archives at the source before any separately approved transfer. This replaces machine-wide inspection. It requires no access to the backup machine or provider for this rehearsal. Keep a distinct recovery key outside the source, verify isolated recovery before go and retain the existing time, spend, ownership and teardown controls. Treat existing unverified drafts as planning material only. The operator guide and report are the deliverables. No changes to the runtime, live state, credentials or infrastructure.


### Merged 16 GiB pilot · 17 December 2026

The operator authorized resumption after #47. This supersedes the earlier 8 GiB choice. Use one STARTER-4xCPU-16GB group with 50 GiB Standard and one IPv4 per worker and unchanged bounds. Archive the previous report. Repeat release, quota, pricing, placement and registry checks. Use a fresh profile and kit only with verified protection and inputs. Preserve the synthetic recovery result with its original scope. It cannot establish actual restore time or current custody. Keep publication blocked without all existing safeguards and explicit operator clearance. No change to the mandate or deployment boundary.
