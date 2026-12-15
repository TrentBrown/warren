# Spec - tb-10-upcloud-uks

**Feature:** `tb-10-upcloud-uks`
**Created:** 2026-12-15

## Summary

[Warren #10](https://github.com/TrentBrown/warren/issues/10) gives operators a reproducible UKS definition with a local preview. The deliverable ends at a reviewed infrastructure definition and rendered add-ons. A live pilot requires a separate decision.

## Definition of Done

The global Definition of Done in the software development workflow applies.
Use the repository checks in AGENTS.md plus focused OpenTofu and Kustomize checks. Record simulated evidence as such.

## Failure model

Handled conditions:

- A clean Linux checkout with the documented OpenTofu and kubectl versions and a local provider installation or network access to install the locked provider. Tests use a mock UpCloud provider. Rendering uses local inputs, including a fixture cluster UUID.
- One zone per cluster, one canonical RFC 1918 IPv4 subnet, one or more operator IPv4 /32s, a development or production HA plan and one or more named Cloud Native groups. Counts are positive integers. Examples use the spike's worker shape.
- A default autoscaler render and explicit opt-ins for placeholders and gVisor. Inputs come from the module and documented operator settings.

Outside the model, reject invalid CIDRs, missing operators, unsupported cluster plans, empty groups, inconsistent counts and incomplete required render inputs with a diagnostic and a nonzero exit. Report missing tools or provider setup failures. Operators verify available zones, Kubernetes versions, worker plans, quotas, credential access, networking and prices before a future rollout. Offline checks cannot establish provider behavior after creation, node joins, live isolation or service health.

## Acceptance Criteria

- **AC1.** A clean example plans one router, a private DHCP network attached to it, one UKS cluster and the configured worker groups. Both dev-md and prod-md-ha are selectable. The example shows two initial CLOUDNATIVE-4xCPU-8GB workers with limits of two and three.
- **AC2.** The API allowlist equals the configured private network CIDR plus the operator /32s, with duplicates removed. A changed subnet updates both uses. Reject invalid, public or noncanonical private subnets, missing operators, malformed operator entries and wider operator ranges including 0.0.0.0/0.
- **AC3.** Each group starts at its configured initial count. Reject empty groups, zero, fractional or inverted bounds and initial counts outside the bounds. After creation the autoscaler owns live counts. Its manifest uses one range per configured group and a total ceiling equal to the sum of the maxima.
- **AC4.** From non-secret module outputs and documented settings, local Kustomize rendering produces a cluster-specific autoscaler with pinned RBAC and a reference to the existing token Secret. Placeholders and the privileged gVisor installer are independently opt-in. Enabled placeholders use operator-specified agent and init images. Missing or unresolved required values fail before emitting usable manifests.
- **AC5.** The documented example yields an inspectable simulated plan and local renders without UpCloud credentials or a running cluster. Kubeconfig fetching is disabled. The example, outputs and manifests contain no credential values. Real local inputs, state, plan files and generated live configuration are excluded from version control.
- **AC6.** The operator guide makes OpenTofu the entry point, describes the planned resources, limits, drift, secrets and add-on order, and clearly marks future rollout, validation and teardown steps including retained storage. Existing Warren deployment helpers and the application overlay still pass their focused checks.

## Rubric

| # | Criterion | Pass | Fail | Evidence |
|---|-----------|------|------|----------|
| R1 | AC1 infrastructure | Both plan variants produce the stated resource relationships and the example matches the specified capacity. | Wrong shape, count, plan or attachment. | Locked provider validation and mock plan assertions. |
| R2 | AC2 API access | Exact filter follows a changed subnet and deduplicates operator addresses. Invalid fixtures fail at input validation. | Extra or missing access, divergent network or accepted invalid fixture. | Positive and negative plan tests. |
| R3 | AC3 scaling | Initial count and lifecycle ownership match the contract. One and multiple groups yield exact bounds and total. Invalid counts fail. | Count reset on update by configuration, missing bounds, wrong total or accepted invalid case. | Resource lifecycle inspection, mock plans and rendered arguments. |
| R4 | AC4 add-ons | Default and opt-in objects, RBAC, ID, Secret reference and images are correct. Incomplete inputs fail. | Wrong resources, unresolved configuration, incorrect binding or successful invalid render. | Parsed fixture renders and refusal tests. |
| R5 | AC5 local preview | Documented simulation and renders succeed credential-free. Provider settings, examples, outputs, ignore rules and manifests meet AC5. | Live dependency, credential persistence or exposed local artifacts on the supported path. | Clean local rehearsal, output review and ignore checks. |
| R6 | AC6 handoff | Guide covers the named steps, limitations and retained volumes. Existing application checks pass. | Omitted handoff step, misleading live claim or regression. | Runbook review, overlay render and helper tests. |

## Changes

Initial specification against the approved design.
