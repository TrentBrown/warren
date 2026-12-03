# Interview - spike/upcloud-k8s

**Feature start:** 2026-12-02
**Status:** concluded 2026-12-02

Working design notes captured during the Grill Me interview for GitHub issue
TrentBrown/warren#1 ("Spike: run Warren's k8s runtime on an UpCloud Managed
Kubernetes dev cluster"). The issue body is the starting spec; this record
captures the decisions the issue leaves open.

Each entry: **Question** / **Answer** / **Answered by:** `human | agent` /
**Decision**.

## Preflight facts (agent-observed, 2026-12-02, host upcloud-1)

- Installed: `gh` 2.105 (authenticated as TrentBrown; scopes gist, read:org,
  repo, workflow — no `write:packages`), `tailscale` 1.104.5, `node`, `jq`.
- Missing: `upctl`, `kubectl`, `helm`, `docker`/`buildx`, `kustomize`, `bun`.
- Passwordless `sudo` is available. Host: Ubuntu 26.04, x86_64, 16 vCPU,
  62 GB RAM, 13 GB free disk.
- Fork TrentBrown/warren is public; default branch `main`.

## D1 — Is gVisor a hard requirement for adoption?

- **Question:** If gVisor (runsc RuntimeClass) is impossible on UKS managed
  nodes, is that a "do not adopt" result, or is the hardened runc pod
  (non-root, no privilege escalation, RuntimeDefault seccomp, uid split,
  NetworkPolicy) enough?
- **Answer:** Nice-to-have.
- **Answered by:** human
- **Decision:** gVisor is not an adoption gate. Hardened runc plus enforced
  NetworkPolicy is sufficient to recommend adoption. If gVisor is unavailable,
  record why and the alternatives (Kata, Sysbox, self-managed node group) as a
  risk, and the spike still continues to the end-to-end run.

## D2 — Is enforced NetworkPolicy a hard requirement?

- **Question:** NetworkPolicy is what blocks run pods from the cloud metadata
  endpoint and peer pods. Treat enforcement as a hard adoption requirement?
- **Answer:** Hard requirement (agent-recommended option accepted).
- **Answered by:** human
- **Decision:** If the UKS CNI does not enforce Kubernetes NetworkPolicy, and
  Cilium/Calico cannot be added, the recommendation is "do not adopt UKS
  as-is". Verification must be behavioural (a blocked connection observed from
  a run-labelled pod), not just "the CNI is Cilium".

## D3 — Where are images built and stored?

- **Question:** Docker is missing on upcloud-1 (passwordless sudo available).
  Build locally or in GitHub Actions; public or private GHCR?
- **Answer:** Docker here + public GHCR.
- **Answered by:** human
- **Decision:** apt-install Docker Engine + buildx on upcloud-1 (an accepted
  system change on this dev host), build the three images for `linux/amd64`
  with `deploy/docker/build-images.sh`, and push them as public packages to
  `ghcr.io/trentbrown/…` using a PAT with `write:packages` supplied through the
  secret card. Public images mean no imagePullSecret in the cluster. Before the
  first push, confirm no secret or host-specific file is baked into an image.

## D4 — Throwaway test repo and Git credential

- **Question:** Agent creates a private repo and Trent issues a fine-grained
  PAT scoped to only that repo?
- **Answer:** As proposed.
- **Answered by:** human
- **Decision:** The agent creates private `TrentBrown/warren-uks-spike-test`
  with `gh`, seeded with a README and a small source file for claude-code to
  edit. Trent creates a fine-grained PAT scoped to that one repo (Contents RW,
  Pull requests RW, Metadata R) and supplies it through the secret card. At
  teardown both are deleted. Note: the host `gh` token lacks `delete_repo`, so
  repo deletion is either done by Trent or after a scope refresh he approves.

## D5 — Private console access

- **Question:** Tailscale Kubernetes operator (OAuth client + ACL tags, new
  tailnet device) or `kubectl port-forward` on upcloud-1?
- **Answer:** Operator (agent-recommended option accepted).
- **Answered by:** human
- **Decision:** Install the Tailscale Kubernetes operator and expose
  `svc/warren` as a tailnet-only device; no public ingress, no
  `type=LoadBalancer` Service. Trent supplies an OAuth client and the ACL tag
  edits. This also exercises the access path recommendation (a) depends on.
  Known UKS issues to handle (UpCloud FAQ): UpCloud LBs use 100.64.0.0/10, and
  Cilium kube-proxy replacement needs socket-LB `hostNamespaceOnly`
  (`bpf-lb-sock-hostns-only: "true"`) for the operator. `kubectl port-forward`
  stays the fallback if the operator cannot be made to work.

## D6 — What does the ~$50 cap cover?

- **Question:** UpCloud only, or UpCloud + Anthropic API combined?
- **Answer:** UpCloud only; API separate.
- **Answered by:** human
- **Decision:** The ~$50 cap applies to UpCloud spend. Anthropic API spend is
  tracked and reported separately. The agent sets a per-run `maxCostUsd` and
  uses a cheap model with a trivial task for the load/latency runs, and a
  realistic small task for the end-to-end run.

## D7 — Zone and node plan

- **Question:** Zone and node plan for the single autoscaling node group?
- **Answer:** us-sjo1, CLOUDNATIVE-4xCPU-8GB.
- **Answered by:** human
- **Decision:** Zone `us-sjo1` (same zone as upcloud-1). Control plane
  `dev-md` (Development, $0). One node group, plan `CLOUDNATIVE-4xCPU-8GB`
  ($37/mo ≈ $0.055/h per powered-on node, plus its standard-tier disk billed
  per GiB-hour), autoscaling 1–3 nodes. At Warren's default run request
  (1 CPU / 2 GiB) a node fits about 3 runs, so the density test needs lower
  per-run requests (see D8).

## D8 — Packing-density method on 4x8 nodes

- **Question:** Measure density at default requests, overcommitted requests,
  or both?
- **Answer:** Both passes (agent-recommended option accepted).
- **Answered by:** human
- **Decision:** Pass 1 dispatches a burst at the default request
  (1 CPU / 2 GiB) to show the real ceiling and Pending behaviour. Pass 2 sets
  the test project's `.warren/config.yaml` `resources` to requests 250m CPU /
  1 GiB with the default 4 CPU / 4 GiB limits and dispatches up to 20 runs.
  Each pass records pods per node, CPU and memory use, OOMKills and CPU
  throttling.

## D9 — gVisor effort

- **Question:** How much effort on installing gVisor on UKS managed nodes?
- **Answer:** Timebox ~2h (agent-recommended option accepted).
- **Answered by:** human
- **Decision:** Try the privileged-DaemonSet route (runsc + shim via hostPath,
  containerd runtime handler, containerd restart, `gvisor` RuntimeClass) for
  about two hours of work. If it works, run one Warren run with
  `resources.runtimeClass: gvisor` and verify the gVisor kernel via
  `dmesg`/`uname`. If it fails or needs unsupported node changes, stop and
  record why plus the alternatives (Kata, Sysbox, self-managed node group).
  The node group is created with upcloud-1's SSH public key so node-level
  diagnosis stays possible (UKS only accepts `ssh-key` at creation).

## D10 — Repo deliverables and delivery

- **Question:** What lands in the repo and where does it go?
- **Answer:** PR to fork main (agent-recommended option accepted).
- **Answered by:** human
- **Decision:** On `spike/upcloud-k8s`: (1) a committed, placeholder-only
  `deploy/k8s/overlays/upcloud/` overlay (GHCR image refs, Postgres component,
  secret templates deleted, no ingress) plus a gitignored
  `deploy/k8s/overlays/upcloud-live/` for real values; (2) the small manifests
  the spike needs (cluster-autoscaler wiring, overprovisioning placeholder,
  gVisor installer if it works); (3) an UpCloud section in
  `docs/RUNBOOK-K8S.md` with findings; (4) these GateReeve workflow docs under
  `docs/issues/spike/upcloud-k8s/`. Delivered as a PR from
  `spike/upcloud-k8s` into `TrentBrown/warren` `main`, merged only on Trent's
  explicit per-PR authorization. Measurements and milestones go to issue #1.

## D11 — Model credential and pricing (supersedes D6)

- **Question:** How do the spike's claude-code runs authenticate? The agent
  first proposed a dedicated Anthropic Console API key (the issue's stated
  posture), then laid out the published terms on subscription OAuth tokens.
- **Answer (2026-12-02, verbatim summary):** "Kubernetes as a backend will not
  be practical if we cannot use subscription pricing. I would likely abandon
  this attempt if that's the case. Furthermore, we need to have a lot of
  comfort around the use of subscriptions that our accounts, either for
  Anthropic or OpenAI, will not get banned." Asking the labs for written
  approval is "a non-starter"; instead "do our own research … whether anyone
  else has done something very similar or … what other software packages do".
  Trent's working view: running the official harness via a CLI invocation
  should give the labs no reason to complain, and running it in Kubernetes is
  not fundamentally different from running it on an EC2/UpCloud VM.
- **Answered by:** human
- **Decision (provisional):** Subscription pricing is a hard requirement for
  Kubernetes to be worth adopting, and supersedes the issue's API-key posture
  and D6. No cloud resources are created until the subscription question is
  settled by the agent's research (official vendor tooling, enforcement
  history, comparable products). Agent-observed fact: Warren's k8s pod builder
  only injects `ANTHROPIC_API_KEY` from a Secret
  (`src/runtime/k8s/pod-env.ts`); `CLAUDE_CODE_OAUTH_TOKEN` is supported by the
  local runtime but is not forwarded to run pods, so subscription auth on k8s
  needs a small code change.

- **Research (agent, 2026-12-02):** Anthropic documents `claude setup-token`
  / `CLAUDE_CODE_OAUTH_TOKEN` "for CI pipelines and scripts", its own GitHub
  Action accepts `claude_code_oauth_token`, and staff (Thariq Shihipar,
  2026-02-18; Boris Cherny, 2026-04-04) endorsed personal headless `claude -p`
  use on subscriptions. Confirmed enforcement targeted third-party harnesses
  posing as Claude Code, account sharing/resale, and classifier false
  positives; no confirmed ban for the unmodified CLI on one's own work. Grey
  area: volume/concurrency ("ordinary, individual usage"). OpenAI documents
  ChatGPT-login `codex exec` on trusted private runners but says not to share
  one `auth.json` across concurrent jobs or machines.
- **Final answer:** "Re-scoped subscription spike" (agent-recommended option).
- **Decision:** Runs authenticate with Trent's own Claude subscription via a
  `claude setup-token` token (`CLAUDE_CODE_OAUTH_TOKEN`), never an API key.
  The unmodified official `claude` binary only; no change to client
  identifiers or telemetry. Only Trent's own throwaway repo. About 5–8 real
  runs in total, at most 3 concurrent (enforced with Warren's project
  concurrency cap). Warren's k8s pod builder gets a small code change, with
  tests, to inject `CLAUDE_CODE_OAUTH_TOKEN` from an optional Secret key.
  Packing density, autoscaling and scale-down are measured with synthetic pods
  that mirror run-pod requests, limits and labels but make no model calls.
  The recommendation compares UKS against a single VM for a
  concurrency-capped, subscription-driven Warren. Codex/OpenAI stays out of
  scope. D6 is superseded: there is no Anthropic API spend.

## D12 — Density method revised (supersedes D8's use of real runs)

- **Question:** Follows from D11.
- **Answered by:** agent (derived from D8 + D11; confirm at design approval)
- **Decision:** D8's two passes (default 1 CPU / 2 GiB requests, then
  250m / 1 GiB requests with 4 CPU / 4 GiB limits, up to 20 pods) run as
  synthetic pods in `warren-runs` carrying the run-pod labels and the same
  securityContext, with a CPU/memory load profile modelled on a measured real
  run, instead of real claude-code runs. Real runs cover the end-to-end run,
  warm/cold/placeholder latency samples and the isolation checks.

## D13 — Cost scenarios, issue record and teardown

- **Question:** Replace the issue's 10-concurrent / 300-run cost scenarios,
  record the re-scope on the issue, and tear down by default?
- **Answer:** Agree (agent-recommended option accepted).
- **Answered by:** human
- **Decision:** Cost estimates cover a capped scenario (one idle node as the
  baseline, bursts to two nodes at ≤3 concurrent runs) plus a same-workload
  single-VM comparison. The original scenarios appear only as a footnote
  estimate. The re-scope is recorded as a comment on issue #1; the issue body
  stays as written. The cluster and every billed resource are torn down at
  the end by default.

**Interview status:** concluded 2026-12-02.
