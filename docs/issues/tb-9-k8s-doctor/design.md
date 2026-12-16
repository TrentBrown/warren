# Design - tb-9-k8s-doctor

**Status:** proposed for independent review

## Problem

[Warren #9](https://github.com/TrentBrown/warren/issues/9) asks for a provider-neutral version of the manual Kubernetes isolation and readiness checks. The evidence in docs/issues/spike/upcloud-k8s/evidence/p9-isolation.txt describes one past cluster. A manifest alone cannot establish runtime enforcement.

## Intent

Give an operator one repeatable pass/fail report for a prepared, trusted test deployment. Keep cloud setup, application deployment and job scheduling separate. This work ends before provisioning.

## Chosen shape

- Add a nested `warren doctor k8s` CLI command. Preserve both existing modes and the CLI output contract. Report named rows with concise corrective hints and an overall exit status.
- Require a named kubectl context and live and terminal test run IDs. Use an existing private loopback port-forward to that same Warren and its operator token. Require trusted test projects, images and kubeconfig. Document a peer fixture selected by Warren's ingress policy with a known listener, and an independent control pod outside run policy in the run namespace. Require the control to be on the same node as the live pod for comparable metadata access. Both must use ordinary pod networking. Operators prepare and remove these fixtures separately. The command only reads named resources and executes fixed probes. It never dispatches jobs or creates, patches or deletes resources.
- Before probes, snapshot all three named pods (UID, node, pod IP, labels, deletion state, container identities, restart counts and running state), require distinct identities and addresses, and verify the live and terminal run IDs and states in Warren. Repeat the reads after the probes. Fail the overall verdict on missing, changed, deleting or restarted subjects, including a run that leaves running state. Bracket negative probes with successful positive controls, including the peer listening on its own pod IP. Treat any lost witness as a failed isolation check. Resolve the live pod with Warren's naming and label conventions. Check identity, restricted policy selection, running agent, successful workspace init, both images with Always pull policy and runtime-reported IDs. Check any requested or selected RuntimeClass by observing the resource and the running pod's matching class. Inspect pod volumes and actual default token path. Check the real named agent process under PID 1 for a distinct non-root UID and NoNewPrivs.
- Use bounded kubectl exec in the trusted fixtures and live agent. Check TCP isolation from metadata (never read metadata), the peer listener and the Kubernetes API Service. Compare with successful controls on the same targets, including the peer's own listener. Missing controls, refusal, DNS failures or probe errors cannot establish denial. Separately check DNS, the Warren callback Service health and TLS reachability of documented Git and model hosts. Scope results to the sampled destinations and time.
- Confirm the two run identities and states against the same operator-selected Warren. Use the standard V1 shared secret deployment. Read WARREN_API_TOKEN from the operator environment only. It must be the instance base operator secret that also keys Warren's createHmacRunTokenMinter, as in src/runs/spawn/run-token.ts. Do not accept it on argv, forward it to kubectl or fall back to ambient client profiles. A missing key, a delegated operator token or an incompatible signing setup cannot yield a pass. Use the existing run-token minter locally for the terminal test run only. Require Warren's specific terminal 401 on that run's callback. Reject redirects, generic authentication failures and missing runs. Keep credentials out of subprocess arguments, diagnostics and reports. Bound subprocess and HTTP work and emit only known results. No inbox reads on active work.
- Exercise the production command with synthetic responses and controlled local tests. Document the separate live acceptance steps and the limits of pre-provisioning evidence.

## Alternatives considered

A managed test workload would require additional permissions and a cleanup protocol. A static manifest check could pass with an unenforced policy or a cached image. Reading actual observations from prepared subjects keeps the operator in control.

## Constraints

Work in an isolated Warren checkout. No cluster or infrastructure provisioning, release, live tests or changes to dispatch, server authorization, network policy, or existing doctor behavior. The standard deployment profile is Linux, IPv4 and Bun in trusted test containers. The design uses Kubernetes interfaces without provider-specific APIs.

## Open risks

Some clusters lack a reachable metadata service even outside policy. That leaves isolation unproven and fails the check. An Always pull check establishes registry access at startup, subject to kubelet caching semantics. The CLI trusts operator-selected loopback forwarding and trusted pods. A hostile image could falsify observations. A job ending mid-test or a replaced fixture must not yield an unqualified pass. Later live validation must prove real policy enforcement, credentials and provider behavior.

## Changes

Addressed the first review by requiring a same-node control, before/after subject continuity and the V1 shared secret contract.
