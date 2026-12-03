# Design - spike/upcloud-k8s

**Status:** approved (gate passed 2026-12-02)

Source: GitHub issue TrentBrown/warren#1 and the concluded design interview
(`interview.md`, decisions D1–D13).

## Problem

Warren's `k8s` runtime has only been proven on GKE Autopilot. Trent wants to
know whether UpCloud Managed Kubernetes (UKS) is a good home for Warren runs,
and where the Warren console should live in a real deployment. During the
interview a constraint emerged that reshapes the question: Kubernetes is only
worth adopting if runs use Trent's own Claude subscription rather than API
pricing, and only in a way that gives high comfort the account will not be
banned (D11). A single subscription caps useful concurrency, so the spike no
longer asks "can UKS absorb 10–30 concurrent runs?". It asks "is UKS a better
host than a single VM for a concurrency-capped, subscription-driven Warren?".

## Intent

Produce evidence, not a production deployment:

1. One `claude-code` run completes end to end on UKS against a throwaway repo
   and pushes a branch, authenticated with Trent's subscription token.
2. Measured start latency (warm node, cold node via autoscaler scale-up, and
   with placeholder pods), pods per node, scale-down time and actual spend.
3. NetworkPolicy enforcement verified behaviourally (hard requirement, D2);
   gVisor verified or ruled out within a ~2h timebox (nice-to-have, D1/D9).
4. A written recommendation: adopt UKS or not, compared against a single VM
   under a subscription concurrency cap, and console location (a) in-cluster
   or (b) on Playpen.

## Chosen shape

**Cluster (D7).** UKS in `us-sjo1`, Development control plane (`dev-md`,
$0). A private SDN network created first, with DHCP on, DHCP default route
off, and a CIDR that avoids UKS's reserved ranges and the `us-sjo1` utility
range (for example `172.24.10.0/24`). One node group, `CLOUDNATIVE-4xCPU-8GB`
with a standard-tier disk, starting at 1 node, created with upcloud-1's SSH
public key (D9). The Kubernetes API is restricted with
`--kubernetes-api-allow-ip` to upcloud-1's public IP. UKS has no managed
autoscaler, so the UpCloud cluster-autoscaler is installed in-cluster with
`--nodes=1:3:<group>` and its own UpCloud API credential. Every billed object
is created only after Trent approves the exact commands and cost estimate.

**Images (D3).** Docker Engine + buildx installed on upcloud-1. The three
images (`warren`, `warren-agent`, `warren-workspace-init`) are built for
`linux/amd64` with `deploy/docker/build-images.sh`, tagged with the git SHA,
checked for baked-in secrets, and pushed as public packages to
`ghcr.io/trentbrown/…` with a `write:packages` PAT. No imagePullSecret.

**Warren in the cluster (Option A).** A committed, placeholder-only overlay
`deploy/k8s/overlays/upcloud/` built on `base` plus the Postgres component,
with the secret templates deleted, the ingress removed, GHCR image refs, and
`WARREN_K8S_*` settings. Real values go in a gitignored
`deploy/k8s/overlays/upcloud-live/`. Secrets are created imperatively. The
callback path is the in-cluster Service (`WARREN_K8S_CALLBACK_*`).

**Subscription auth (D11).** Runs use a `claude setup-token` token as
`CLAUDE_CODE_OAUTH_TOKEN`, never an API key. Warren's k8s pod builder
(`src/runtime/k8s/pod-env.ts`) does not forward that variable today, so a
small code change injects it into the agent container as an optional
`secretKeyRef` from a Secret in `warren-runs`, with unit tests, and the
control plane learns about it so the run's cost basis records
`subscription_estimate`. No `ANTHROPIC_API_KEY` exists anywhere in the
cluster. The unmodified official `claude` binary is the only harness; client
identifiers and telemetry are left alone. Only the throwaway repo is used. At
most 3 runs run at once, enforced by Warren's per-project concurrency cap, and
about 5–8 real runs happen in total.

**Test repo and Git (D4).** Agent-created private
`TrentBrown/warren-uks-spike-test` with a README and a small source file, and a
fine-grained PAT scoped to that repo only. Both are deleted at teardown.

**Console access (D5).** The Tailscale Kubernetes operator exposes
`svc/warren` as a tailnet-only device. Known UKS issues are handled up front:
Cilium's socket-LB is set to host-namespace-only, and the operator's address
use avoids UpCloud's `100.64.0.0/10` LB range. `kubectl port-forward` on
upcloud-1 is the fallback. No public ingress and no `type=LoadBalancer`
Service.

**Measurements.**
- End-to-end run: pod start, events streamed, finalize, branch pushed, pod
  reaped.
- Start latency (dispatch to first event): warm node; cold node via
  autoscaler scale-up; with a low-priority overprovisioning placeholder
  Deployment holding spare room.
- Density, autoscaling and scale-down (D8, D12): synthetic pods in
  `warren-runs` with run-pod labels, securityContext and requests/limits.
  Pass 1 at 1 CPU / 2 GiB, pass 2 at 250m / 1 GiB requests with 4 CPU / 4 GiB
  limits, up to 20 pods. Record pods per node, CPU and memory use, OOMKills,
  throttling, and time until empty nodes are removed.
- Isolation from inside a real run pod: non-root, no privilege escalation,
  RuntimeDefault seccomp, no mounted ServiceAccount token, NetworkPolicy blocks
  peer pods and the metadata endpoint while allowing DNS, the callback Service
  and GitHub/Anthropic egress, and the run's callback token stops working after
  the run ends. gVisor checks (`dmesg`, `uname`) if the timeboxed install works.
- Docker builds: record whether any run needs Docker.
- Storage: default StorageClass, binding mode, reclaim policy, RWX
  availability.

**Cost (D13).** Actual UpCloud spend from `upctl account billing`, kept at or
under ~$50. Monthly estimates for a capped scenario (1 idle node, bursts to 2
nodes at ≤3 concurrent runs) and a same-workload single-VM comparison; the
issue's original 10-concurrent and 300-run scenarios as a footnote only.

**Deliverables (D10).** On `spike/upcloud-k8s`: the upcloud overlay, the small
manifests the spike needs (autoscaler wiring, overprovisioning placeholder,
gVisor installer if it works), the `CLAUDE_CODE_OAUTH_TOKEN` pod-builder change
with tests, an UpCloud section in `docs/RUNBOOK-K8S.md`, and these workflow
docs. A PR into `TrentBrown/warren` `main`, merged only on Trent's explicit
per-PR authorization. Milestone comments with measurement tables on issue #1,
starting with a comment recording this re-scope.

**Teardown (D13).** At the end, in order: uninstall the Tailscale operator
(removing its tailnet device), delete Warren and Postgres, delete PVCs and
confirm no block-storage volumes remain (UpCloud CSI may default to
`Retain`), delete the cluster, then the network. Verify with `upctl` that no
server, storage, load balancer or network remains, and record the final
spend. Revoke the setup-token, the GHCR PAT and the repo PAT, and delete the
test repo.

## Alternatives considered

- **Anthropic Console API key** (the issue's original posture): rejected in
  D11. Kubernetes is not worth adopting at API prices for Trent.
- **Real claude-code runs for the density bursts:** rejected in D12. They add
  subscription volume that sits in the policy grey area and would measure
  subscription rate limits rather than Kubernetes packing.
- **Asking Anthropic/OpenAI for written approval:** rejected by Trent as
  unlikely to get a clear answer; replaced by the agent's evidence review.
- **Console on Playpen (option b):** optional phase 2 per the issue; not built
  here, assessed in the recommendation.
- **GitHub Actions or rootless builds, private GHCR, UpCloud Container Registry
  (open beta):** D3 chose local Docker + public GHCR for iteration speed and
  no pull secret.
- **`kubectl port-forward` only:** D5 chose the operator because it tests the
  access path option (a) depends on; port-forward remains the fallback.
- **CLOUDNATIVE-8xCPU-16GB nodes:** Trent chose 4x8 (D7); density uses
  overcommitted requests in pass 2 instead.
- **gVisor as an adoption gate:** D1 made it nice-to-have.

## Constraints

- UpCloud spend about $50 or less; Anthropic usage on Trent's subscription
  only, about 5–8 real runs, ≤3 concurrent.
- `us-sjo1`, Development tier, one node group autoscaling 1–3 nodes.
- No public ingress, no `type=LoadBalancer`, Kubernetes API IP-restricted.
- Never touch Playpen, its `warren.service`, the GateReeve pilot, production
  or client repos.
- Secrets only through the secret card, Kubernetes Secrets and gitignored
  files; never in the repo, the issue or command output.
- No cloud resource is created without Trent's explicit go-ahead on the exact
  commands and cost.
- Codex/OpenAI, production hardening and multi-user auth are out of scope.
- Repo gates (`bun run check:all`) must pass for the code change; docs are a
  public surface.

## Open risks

- **Subscription policy.** Anthropic changed this area about five times in
  2026. The documented `setup-token` path is the sanctioned one, but sustained
  concurrency is a grey area and suspensions can be automated and vague. The
  recommendation must carry this risk and the concurrency cap that limits it.
- **The setup-token lives in a cluster Secret.** It is a one-year credential
  tied to Trent's account; it is revoked at teardown.
- **`--bare` may become the default for `claude -p`** and does not read
  `CLAUDE_CODE_OAUTH_TOKEN`; the agent image pins the CLI version, so a future
  bump needs checking.
- **NetworkPolicy:** Cilium is the documented CNI, but enforcement and
  metadata-endpoint reachability from pods are unconfirmed until tested. A
  failure here is a "do not adopt" finding (D2).
- **gVisor:** no UpCloud guidance; a containerd restart on a managed node is
  unsupported territory and could disrupt the node.
- **Tailscale operator on UKS:** needs the documented Cilium change, which
  modifies a UKS-managed Helm release.
- **Autoscaler:** user-installed, the reference image is older than the
  cluster's Kubernetes version, it needs an UpCloud API credential inside the
  cluster, and it will not scale up just to reach its minimum.
- **Billing leaks:** retained volumes, any load balancer, and prepaid-credit
  behaviour; teardown verification guards these.
- **Cold start includes the image pull** of a large agent image on a fresh
  node; the placeholder-pod measurement shows how much is avoidable.

## Changes

- **2026-12-03.** Zone moved to `us-chi1` by Trent after two `us-sjo1`
  failures (spec C1, scratchpad [9]). The UKS API filter must include the
  cluster's private CIDR plus each operator address; a null or `0.0.0.0/0`
  filter blocked access (scratchpad [10]).
- **2026-12-03.** GHCR packages stayed private (GitHub creates them private
  and has no API to change visibility); the cluster pulls with a
  ServiceAccount imagePullSecret (scratchpad [7]).
- **2026-12-03.** Acknowledged departure from "API restricted to upcloud-1": while
  diagnosing cluster #1's failed node joins the agent widened the filter, up to
  `0.0.0.0/0` (scratchpad [8]); that cluster is deleted, and the rule since
  scratchpad [10] is operator /32s plus the cluster CIDR (spec C7).
- **2026-12-03.** Tailscale operator not installed; `kubectl port-forward`
  fallback used (spec C3).
- **2026-12-03.** UKS's managed add-ons give an effective two-node floor
  (scratchpad [6]).
