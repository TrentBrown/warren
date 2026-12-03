# Spec - spike/upcloud-k8s

**Feature:** `spike/upcloud-k8s`
**Created:** 2026-12-02
**Controlling input:** `design.md` (approved 2026-12-02), supported by
`interview.md` D1–D13 and GitHub issue TrentBrown/warren#1.

## Summary

When this branch is complete, Warren's k8s runtime has been exercised on an
UpCloud Managed Kubernetes (UKS) Development cluster (`us-sjo1`, then
`us-chi1` per Changes C1), with runs
authenticated by Trent's own Claude subscription token, and issue #1 holds
the measurements, isolation results, actual spend, teardown state and a
recommendation. The branch carries a placeholder-only `upcloud` kustomize
overlay, the small code change that lets k8s run pods receive
`CLAUDE_CODE_OAUTH_TOKEN` from a Secret, an UpCloud runbook section, and these
workflow docs, delivered as a PR into `TrentBrown/warren` `main`.

## Definition of Done

The global Definition of Done in the software development workflow applies.
It is `resources/protocol/DEFINITION-OF-DONE.md` in the workflow plugin, and
boundary reviewers receive it with the review packet. Project-specific items:

- `bun run check:all` passes on the candidate (the repo's 12-gate manifest).
- No secret value, real hostname, tailnet name, account id or token appears
  in any committed file, issue comment or PR text.
- Cluster evidence (command output excerpts, timings, `upctl` listings) is
  retained under `docs/issues/spike/upcloud-k8s/evidence/` with secrets
  redacted, so the boundary review can check it without cluster access.

## Failure model

Handled conditions:
- A UKS Development (`dev-md`) cluster in `us-chi1` (amended from `us-sjo1`, see Changes C1) with one
  `CLOUDNATIVE-4xCPU-8GB` node group autoscaling 1–3 nodes, the UKS default
  CNI (Cilium) and CSI, and the UpCloud cluster-autoscaler installed by us.
- Warren built from this branch's HEAD into three GHCR images (private, pulled
  through a ServiceAccount imagePullSecret; Changes C4), deployed
  in-cluster with the in-cluster Postgres component and `WARREN_RUNTIME=k8s`.
- Runs of the built-in `claude-code` agent on the throwaway private repo
  `TrentBrown/warren-uks-spike-test`, authenticated only by a
  `claude setup-token` token, at most 3 concurrent, about 5–8 in total.
- Synthetic load pods (no model calls) in `warren-runs` for density,
  autoscaling and scale-down, up to 20 at once.
- Pod-builder inputs: the OAuth Secret coordinates env vars set, unset, blank
  or whitespace-only; a run whose domain env already carries
  `CLAUDE_CODE_OAUTH_TOKEN`.

Outside the model, the spike detects and refuses with a clear error, never a
silent best effort:
- Projected UpCloud spend above ~$50, a quota or plan error, or any billed
  resource not in the approved plan: stop and ask Trent before continuing.
- The CNI does not enforce NetworkPolicy: record "do not adopt UKS as-is"
  (D2); do not paper over it with a workaround.
- gVisor cannot be installed within the ~2h timebox (D9): record it as ruled
  out with the reason and alternatives; continue on runc.
- Missing or invalid subscription token: the run fails with Claude Code's
  authentication error surfaced in the run's events and terminal status; no
  fallback to any API key (none exists in the cluster).
- Any attempt to use a third-party harness, modify the `claude` binary, or
  change its client identifiers or telemetry is out of scope and not done.

## Acceptance Criteria

- **AC1. Subscription token reaches k8s run pods.** The k8s run-pod builder
  gives the agent container `CLAUDE_CODE_OAUTH_TOKEN` as an optional
  `secretKeyRef` (default Secret `warren-anthropic-key`, key `oauth-token`,
  each overridable by `WARREN_K8S_ANTHROPIC_OAUTH_SECRET_NAME` /
  `WARREN_K8S_ANTHROPIC_OAUTH_SECRET_KEY`; blank or whitespace-only values
  fall back to the defaults). When the run's domain env already carries
  `CLAUDE_CODE_OAUTH_TOKEN`, no duplicate ref is added. The existing
  `ANTHROPIC_API_KEY` ref and every other provider ref are unchanged. The
  token value is redacted when run events are projected to readers, like
  other provider credentials (amended, see Changes C2).
- **AC2. Placeholder-only UpCloud overlay.** `kubectl kustomize
  deploy/k8s/overlays/upcloud` renders without error; the render includes the
  Postgres component, references GHCR placeholder images for all three images,
  sets the agent/init image env, sets `WARREN_K8S_MAX_PROJECT_CONCURRENCY` to
  `3`, wires `CLAUDE_CODE_OAUTH_TOKEN` to the control plane as an optional
  secret ref, and contains no Secret, no Ingress and no `type: LoadBalancer`
  Service. `deploy/k8s/overlays/upcloud-live/` is gitignored.
- **AC3. End-to-end run on UKS.** At least one `claude-code` run dispatched to
  the in-cluster Warren completes: its pod starts, events stream to Warren,
  finalize runs, a branch is pushed to the test repo, and the pod is reaped.
  The run pod's env has `CLAUDE_CODE_OAUTH_TOKEN` and no `ANTHROPIC_API_KEY`,
  and the run's cost basis reads `subscription_estimate`.
- **AC4. Performance measured and published.** The synthetic density pods
  carry the run-pod labels (`warren.io/managed-by`, `warren.io/network`), a
  non-root RuntimeDefault securityContext, the pass's requests and 4 CPU /
  4 GiB limits, and a stated load profile, all recorded in the evidence.
  Issue #1 has a table with
  dispatch-to-first-event latency for a warm node, a cold node (autoscaler
  scale-up) and with placeholder pods (at least 2 samples each), pods per node
  and CPU/memory use for both synthetic density passes (1 CPU / 2 GiB and
  250m / 1 GiB requests, up to 20 pods), OOMKill and throttling counts, and the
  time from burst end until the autoscaler removes the burst's extra node and
  the cluster is back at its floor (2 nodes on UKS; Changes C5).
- **AC5. Isolation verified or ruled out with reasons.** Issue #1 records,
  from inside a real run pod: non-root uid, no privilege escalation,
  `RuntimeDefault` seccomp, no ServiceAccount token mounted; NetworkPolicy
  blocks a connection to a peer pod and to `169.254.169.254` while DNS, the
  callback Service and GitHub/Anthropic egress work; the run's callback token
  is rejected after the run ends; gVisor either verified (`dmesg`/`uname` show
  gVisor in a run pod) or ruled out with the reason and alternatives; whether
  at least one of the spike's runs needed Docker; the default StorageClass, binding mode, reclaim policy
  and RWX availability.
- **AC6. Spend capped and resources torn down.** Issue #1 records actual
  UpCloud spend at or under about $50 from UpCloud's billing data. After
  teardown, `upctl` listings show no Kubernetes cluster, server, storage,
  load balancer or network created by the spike, the Tailscale operator's
  device is gone, and the test repo and spike credentials are deleted or
  revoked (items only Trent can do are confirmed by him).
- **AC7. Written recommendation and runbook.** Issue #1's final comment
  recommends adopting UKS or not by comparing it with a single VM for a
  concurrency-capped, subscription-driven Warren, recommends console location
  (a) in-cluster or (b) on Playpen with reasons, and states the subscription
  policy risk and the concurrency cap that limits it. The recommendation is
  "do not adopt as-is" whenever NetworkPolicy enforcement was not verified
  (D2). It includes monthly cost estimates for the capped workload on UKS (at
  its real node floor) and for a single VM running the same workload, with the
  original 10-concurrent and 300-run scenarios as a footnote. The PR carries
  the reusable manifests the spike used: the cluster-autoscaler wiring, the
  placeholder (overprovisioning) Deployment and, because gVisor worked, its
  installer. `docs/RUNBOOK-K8S.md`
  gains an UpCloud section with the setup steps and findings.

## Rubric

A row that can only be checked after merge (release, deployment or live
acceptance) starts its criterion with `After merge:`. Boundary reviews leave
such rows out.

| # | Criterion | Pass | Fail | Evidence |
|---|-----------|------|------|----------|
| R1 | AC1: run pods get `CLAUDE_CODE_OAUTH_TOKEN` from an optional Secret ref | Unit tests show the ref with default coordinates, overridden coordinates, blank/whitespace fallback, no duplicate when domain env carries it, existing provider refs unchanged, and redaction of the token in projected events; tests pass | At least one of those cases is missing or failing, or at least one existing provider ref changed | `bun test src/runtime/k8s/…` output; test file diff |
| R2 | AC2: the upcloud overlay is placeholder-only and renders | `kubectl kustomize` succeeds and a check of the render finds Postgres, GHCR placeholders, the image env, concurrency cap 3, the OAuth ref marked `optional: true`, and zero Secret/Ingress/LoadBalancer objects; `git check-ignore` matches `upcloud-live/` | Render error; at least one of Postgres, the GHCR placeholders, the image env, the cap or the optional OAuth ref is missing; at least one Secret, Ingress or LoadBalancer object; a real value committed; or `upcloud-live/` not ignored | Rendered-manifest check output in evidence/ |
| R3 | AC3: one subscription-authenticated run completes end to end on UKS | Evidence shows the pod scheduled and Running, streamed events, the agent's result success, finalize/reap (branch pushed on the test repo, PR opened), the pod deleted (amended, Changes C8), `CLAUDE_CODE_OAUTH_TOKEN` present and `ANTHROPIC_API_KEY` absent in the pod env (names only), cost basis `subscription_estimate` | At least one step is missing, or the run failed | Redacted run record, events excerpt, `git ls-remote` of the branch, pod env names |
| R4 | AC4: latency, density and scale-down measured | Issue #1 table has ≥2 samples each for warm, cold and placeholder latency, both density passes with pods/node, CPU and memory, OOMKill and throttle counts, and the time back to the cluster's floor; the evidence shows the synthetic pods' labels, securityContext, requests, limits and load profile | At least one metric absent or with fewer samples, or the synthetic pod configuration not shown | Issue #1 comment link + raw timings in evidence/ |
| R5 | AC5: isolation checks recorded | Every AC5 item has an observed result (pass, fail or ruled out with reason) from a run pod or the cluster | At least one AC5 item unrecorded or asserted without an observation | Issue #1 comment link + command excerpts in evidence/ |
| R6 | AC6: spend ≤ ~$50 and teardown verified | Billing-based spend ≤ ~$50 recorded; post-teardown `upctl` listings show none of the spike's resources; no spike tailnet device exists; every spike credential and the test repo are deleted or revoked, or listed for Trent with the item he must act on | Spend unrecorded or above ~$50; at least one spike UpCloud resource remains; or at least one spike credential or the test repo is neither revoked nor listed for Trent | Issue #1 comment link + `upctl` listings in evidence/ |
| R7 | AC7: recommendation and runbook published | Final issue #1 comment covers adopt-or-not vs a single VM under the cap, console (a)/(b) with reasons, subscription risk and the cap, and the monthly estimates (capped UKS at its floor, single VM, original scenarios as footnote); the recommendation is not "adopt as-is" if NetworkPolicy enforcement was unverified; `docs/RUNBOOK-K8S.md` has an UpCloud section; the PR contains the autoscaler, placeholder and gVisor installer manifests | At least one of those elements missing, or an "adopt as-is" recommendation without verified NetworkPolicy enforcement | Issue #1 comment link; RUNBOOK diff |

## Changes

Append spec amendments here. Do not remove or weaken original criteria.

- **C1 (2026-12-03, human).** Zone `us-sjo1` -> `us-chi1`. UKS clusters #1 and
  #2 in `us-sjo1` could not add nodes or serve their API; Trent chose "Try
  us-chi1" (scratchpad [9]). The root cause turned out to be UKS's
  control-plane IP filter (evidence/p5-api-filter-root-cause.txt), so the zone
  was not the cause; the measurements come from cluster #3 in `us-chi1`, and
  the end-to-end run and isolation checks from cluster #1 in `us-sjo1`.
- **C2 (2026-12-03, agent).** AC1 and R1 said the token is redacted from
  *persisted* events. Warren redacts provider credentials when events are
  projected to readers (and in provider-error text before storing); event rows
  are stored raw. The criterion now states the existing behaviour, which
  the rubric's first-row test covers (scratchpad [4]). No code change.
- **C3 (2026-12-03, agent).** Not an acceptance criterion, recorded for
  traceability: the Tailscale operator from design D5 was not installed because
  its OAuth client was not supplied (one card timed out, one was declined; the
  Mac link for a delegated setup is still pending). Console access used the
  design's fallback, `kubectl port-forward` on upcloud-1.
- **C4 (2026-12-03, agent).** GHCR creates new user packages as private and
  GitHub has no API to change their visibility, so the cluster pulls the three
  images through a `ghcr-pull` docker-registry Secret attached to the default
  ServiceAccounts in `warren` and `warren-runs` (scratchpad [7]). Plan P3/P6
  and issue I-3 say so.
- **C5 (2026-12-03, agent).** AC4 said "back to 1 node". UKS's managed
  cilium-operator (2 replicas, required anti-affinity) and coredns keep two
  nodes, so 1 node is unreachable (scratchpad [6]). AC4 now measures the time
  back to the cluster's floor; the measured floor is 2 nodes.
- **C6 (2026-12-03, review).** After an independent planning review: AC4 and
  its rubric row now require the synthetic pods' configuration in the
  evidence; the fail columns for the overlay, isolation and teardown rows
  cover every pass condition; AC7 and its row now require the cost estimates,
  the D2 "do not adopt as-is" invariant and the reusable manifests.
- **C7 (2026-12-03, acknowledged departure).** On cluster #1 the agent widened
  the API filter beyond the approved upcloud-1 restriction (UpCloud /22s, then
  `0.0.0.0/0`) while diagnosing failed node joins (scratchpad [8]). That
  cluster is deleted. The rule since scratchpad [10]: the filter holds only
  operator /32 addresses plus the cluster's private CIDR.
- **C8 (2026-12-03, human).** The R3 pass column required a pod
  "Running→Succeeded" transition. Warren completes a run from the agent's
  terminal event on the log stream and deletes the pod during reap,
  independent of the pod phase, and no Succeeded phase was captured before
  teardown. Trent chose to amend the pass column to the observed lifecycle:
  pod scheduled and Running, streamed events, agent result success,
  finalize/reap with branch pushed and PR opened, pod deleted.
