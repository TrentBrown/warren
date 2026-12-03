# Plan - spike/upcloud-k8s

**Feature:** `spike/upcloud-k8s`
**Spec:** [`spec.md`](spec.md)
**Design:** [`design.md`](design.md)
**Interview:** [`interview.md`](interview.md)
**Created:** 2026-12-02

## Inputs

- `spec.md` controls scope, required behavior, and rubric mapping.
- `design.md` supplies the chosen architecture, constraints, and boundaries.
- `interview.md` supplies supporting examples, rationale, references, and edge cases.

## Strategy

Do all the free, local work first (code change, overlay, images, test repo),
so the billed window is as short as possible. Then create the cluster only
after Trent's explicit go-ahead on the exact commands and cost, run the
measurements in an order that reuses state (deploy → isolation → e2e run →
latency → synthetic density → scale-down → gVisor timebox), and tear down
promptly. Milestone comments go to issue #1 as each phase lands. Evidence
(redacted) is kept under `docs/issues/spike/upcloud-k8s/evidence/`.

Billed-resource checkpoints, each needing Trent's go-ahead:
1. Network + cluster + first node (`P5`).
2. Any change that adds billed resources beyond the approved plan.

Credentials are requested just in time through the secret card, never in
chat: GHCR `write:packages` PAT (`P3`), repo-scoped fine-grained PAT (`P4`),
UpCloud API credential (`P5`), Tailscale OAuth client + ACL tag edits (`P7`),
`claude setup-token` token (`P8`).

## Steps

- **P1.** Code: in `src/runtime/k8s/pod-env.ts` add an optional
  `CLAUDE_CODE_OAUTH_TOKEN` `secretKeyRef` to the agent container (default
  Secret `warren-anthropic-key`, key `oauth-token`; overrides
  `WARREN_K8S_ANTHROPIC_OAUTH_SECRET_NAME` / `_KEY`, blank → default),
  skipped when the domain env carries the variable; resolve the coordinates in
  `resolveK8sPodConfig` (`pod-spec.ts` is at its size ceiling, so new logic
  lives in `pod-env.ts` or a new small module). Tests: default, override,
  blank/whitespace fallback, no duplicate, other provider refs unchanged, and
  an event-scrub test that an `sk-ant-oat01-…` token is redacted. Update the
  deploy README secrets table and `base/secrets.yaml` template comment for the
  new key. **Advances:** R1.
- **P2.** Overlay: `deploy/k8s/overlays/upcloud/` (base + Postgres
  component; delete secret templates, Ingress; GHCR placeholder images and
  `WARREN_K8S_AGENT_IMAGE`/`_INIT_IMAGE`; `WARREN_K8S_MAX_PROJECT_CONCURRENCY=3`;
  control-plane `CLAUDE_CODE_OAUTH_TOKEN` optional ref from `warren-secrets`
  key `claude-code-oauth-token`; git identity placeholders; postgres PDB not
  needed). Add `deploy/k8s/overlays/upcloud-live/` to `.gitignore`. A small
  render-check script or command records the R2 assertions. **Advances:** R2.
- **P3.** Images: install Docker Engine + buildx on upcloud-1, build the three
  images for `linux/amd64` at the branch SHA, inspect them for baked secrets,
  push to `ghcr.io/trentbrown/{warren,warren-agent,warren-workspace-init}`
  (private packages; spec C4), then delete them locally. Supporting step.
- **P4.** Test repo: create private `TrentBrown/warren-uks-spike-test` with a
  README and a small source file plus `.warren/config.yaml`
  (`admission.maxConcurrentRuns: 3`, git identity, cheap resources for later
  passes); Trent creates the repo-scoped PAT. Supporting step.
- **P5.** Cluster (billed; go-ahead first): present exact `upctl` commands,
  CIDR, node plan and cost; create the SDN network and the `dev-md` cluster in
  `us-sjo1` (moved to `us-chi1`, spec C1) with one `CLOUDNATIVE-4xCPU-8GB` node, SSH key and API IP filter;
  fetch kubeconfig and record its auth shape; record CNI, StorageClasses and
  node runtime; install the UpCloud cluster-autoscaler (`1:3`). Milestone
  comment. **Advances:** R5 (storage/CNI facts), R6.
- **P6.** Deploy Warren: create a `ghcr-pull` docker-registry Secret in
  `warren` and `warren-runs` and attach it to their default ServiceAccounts
  (and the `warren` SA via the live overlay), create the other Secrets imperatively, apply
  `upcloud-live` (built on `upcloud`), confirm Postgres and Warren healthy,
  register the test repo as a project, run `warren doctor`. **Advances:** R3.
- **P7.** Console: install the Tailscale operator with the Cilium
  socket-LB host-namespace-only change and a non-overlapping address setup;
  expose `svc/warren` tailnet-only; fall back to `kubectl port-forward` if it
  fails, recording why. Supporting step (D5).
- **P8.** End-to-end run on the subscription token: dispatch one
  `claude-code` run with a small real task; capture pod lifecycle, events,
  finalize, pushed branch, reaping, pod env names, cost basis. Milestone
  comment. **Advances:** R3.
- **P9.** Isolation from inside a real run pod: securityContext, SA token,
  NetworkPolicy (peer pod, metadata endpoint, DNS, callback, GitHub/Anthropic
  egress), callback-token rejection after the run, Docker need. Milestone
  comment. **Advances:** R5.
- **P10.** Latency: warm samples (node present), cold samples (force a
  scale-up so the run lands on a new node), then add a low-priority
  overprovisioning Deployment (negative PriorityClass, pause pods) and repeat;
  ≥2 samples each, ≤3 concurrent real runs. **Advances:** R4.
- **P11.** Density + scale-down with synthetic pods: pass 1 at 1 CPU / 2 GiB
  requests, pass 2 at 250m / 1 GiB requests with 4 CPU / 4 GiB limits, up to
  20 pods with a load profile based on the e2e run's observed usage; record
  pods/node, `kubectl top`, OOMKills, throttling (cgroup `cpu.stat`), and the
  time back to the cluster's floor (2 nodes on UKS). The pods carry the run-pod
  labels and a non-root RuntimeDefault securityContext (`deploy/upcloud/density.sh`). Milestone comment. **Advances:** R4.
- **P12.** gVisor timebox (~2h): privileged installer DaemonSet + `gvisor`
  RuntimeClass; if it works, one run with `resources.runtimeClass: gvisor` and
  `dmesg`/`uname` evidence; else record why and alternatives. **Advances:** R5.
- **P13.** Teardown and spend: delete Tailscale operator, Warren, Postgres,
  PVCs, autoscaler, cluster, network; verify with `upctl` that nothing
  remains; record billing-based spend; delete test repo (or ask Trent) and ask
  Trent to revoke the PATs and setup-token. Milestone comment. **Advances:** R6.
- **P14.** Runbook + recommendation: UpCloud section in `docs/RUNBOOK-K8S.md`;
  commit the autoscaler, placeholder and gVisor installer manifests under
  `deploy/k8s/overlays/upcloud/addons/`; monthly cost estimates (capped UKS
  at its floor, single VM, original scenarios as footnote);
  final issue #1 comment with the measurements table, isolation results,
  spend, teardown state, UKS vs single VM under the cap, console (a)/(b),
  subscription risk. **Advances:** R7.
- **P15.** Gates and PR: `bun run check:all --bail`, review boundary per the
  workflow, PR into `main`. Supporting step.

## Coverage

R1 ← P1. R2 ← P2. R3 ← P6, P8. R4 ← P10, P11. R5 ← P5, P9, P12. R6 ← P5,
P13. R7 ← P14. P3, P4, P7 and P15 are supporting steps.

## Verification

- P1: focused `bun test` on the touched k8s and scrub tests, `bun run lint`,
  `bun run typecheck` while iterating; one `bun run check:all --bail` on final
  inputs.
- P2: `kubectl kustomize` render check plus `git check-ignore`.
- P5–P13: live-cluster observations captured to `evidence/` with secrets
  redacted, summarized on issue #1.
- **Final step:** Run full rubric evaluation and produce the completion report.
