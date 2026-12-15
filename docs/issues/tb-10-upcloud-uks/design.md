# Design - tb-10-upcloud-uks

**Status:** approved 2026-12-15

## Problem

Warren runs on UpCloud Managed Kubernetes (UKS), but reproducing the December spike requires manual network and cluster creation, editing manifests and substituting values in shell commands. Two trial clusters had API access problems. A missing private network range can leave new workers unable to join when demand rises.

## Intent

Give an operator a reviewable, repeatable definition of the infrastructure for a separate UKS-backed Warren. Make it possible to check that definition on a machine without an UpCloud account. This work ends before provisioning. See [Warren #10](https://github.com/TrentBrown/warren/issues/10) and the [spike measurements](../../RUNBOOK-K8S.md#103-measurements).

## Chosen shape

- **OpenTofu owns infrastructure.** Provide a runnable module under `deploy/upcloud/` using the official UpCloud provider, with a locked provider version and an example input file. Declare a router, private IPv4 network with DHCP, UKS cluster and named Cloud Native worker groups. Keep the spike's standard node connectivity. The private network carries cluster traffic. Private-only workers would also need a NAT gateway. Support the development and high-availability production cluster plans. Require explicit operator addresses and derive the API filter from their /32s plus the same private CIDR that creates the network. Reject empty, malformed and unrestricted inputs.
- **One definition of capacity.** Each group has a plan and positive integer minimum, initial and maximum counts in order. Start the example with one group of two 4-CPU, 8-GB nodes, bounded at two to three. OpenTofu sets the initial count and ignores subsequent count changes. The autoscaler controls the live count. Generate the group flags and overall ceiling from the same settings. A new minimum may require manual action if the current count is lower.
- **Kustomize owns in-cluster add-ons.** Reuse the existing manifests and supply pinned autoscaler permissions. Render the autoscaler with cluster ID and bounds from non-secret module outputs. Allow separate opt-in renders for warm capacity with real image references and the experimental gVisor installer, which modifies managed nodes. Require an existing token Secret by name. Keep these resources separate from the Warren application overlay. A render produces reviewable manifests without applying them.
- **Operator handoff.** Make OpenTofu the documented provisioning path. Retain the existing image, application deployment, measurement and inventory helpers and historical evidence. Explain input preparation, the plan and render boundary, credentials, later operator steps, drift and teardown order including retained volumes. Keep real inputs, state and plan artifacts out of Git. Obtain kubeconfig separately after any future provisioning. Keep credentials out of outputs and disable fetching kubeconfig into state.

## Alternatives considered

Keeping the manual recipe leaves an easy way to omit the private CIDR. Managing Kubernetes through a second provider couples the infrastructure plan to a reachable cluster and credentials. Kustomize already describes the application and can render the add-ons independently. Having OpenTofu reset the worker count on each update would compete with the autoscaler.

## Constraints

Use isolated local validation, a mock-provider plan and fixture renders. Exercise valid and invalid network inputs, group limits, multiple groups, cluster selection, default exclusions, optional add-ons and the existing overlay. Require an inspectable example resource and capacity summary. No live account, state backend, apply, destroy, rollout, cloud spend or changes to the VM fleet. Keep Warren scheduling, CLI, GateReeve and the standing-service work outside this issue.

## Open risks

Mock plans do not establish live availability, prices, node joins, provider convergence after apply or behavior under load. Verify these during a separately authorized pilot, including a second plan after scaling. Check node storage behavior against [upstream issue 976](https://github.com/UpCloudLtd/terraform-provider-upcloud/issues/976). The spike saw memory exhaustion at aggressive packing. Warm capacity can raise idle cost. Recheck the autoscaler version against the selected Kubernetes version before rollout.

## Changes

Initial proposal for supervised review.
