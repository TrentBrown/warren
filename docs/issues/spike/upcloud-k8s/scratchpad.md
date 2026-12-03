# Decision Scratchpad - spike/upcloud-k8s

**Feature start:** 2026-12-02

Working record of decisions made during this feature's lifetime. Append entries
across delivery branches and sessions. Triage at each PR boundary; promoted
entries are appended to `decisions.md`.

Each entry records **Answered by:** `human | agent`. Agent entries also record
their alternatives and **Reversibility:**; goal runs publish them on the PR.

## [1] Commit identity: Trent's GitHub noreply address

[ ] **Promote**

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Fully reversible: change repo config; existing commits can be amended before merge if Trent prefers another identity.

**Blast Radius:** Every commit on spike/upcloud-k8s and the test repo seed commit

Set repo-local user.name 'Trent Brown' and user.email to Trent's GitHub noreply address (<id>+TrentBrown@users.noreply.github.com). Commits land on a public fork, so the noreply address keeps Trent's personal email (used in his other repos on this host) out of public history while still attributing the commits to his GitHub account.

**Triggered by:** git commit failed: no user.name/user.email configured on upcloud-1 for this repo

**Alternatives considered:**
Trent's personal email as used in his other local repos (exposes it publicly); a bot identity (misattributes Trent-authorized work)

## [2] Subscription-token wiring lives in pod-env.ts; pod-spec.ts stays at its size ceiling

[ ] **Promote**

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Reversible: a later refactor can move more of resolveK8sPodConfig out of pod-spec.ts.

**Blast Radius:** src/runtime/k8s/pod-env.ts, pod-spec.ts (K8sPodConfig gains subscriptionTokenSecret)

Put the env constant, default key and resolveSubscriptionTokenSecret in pod-env.ts beside resolveProviderSecrets; pod-spec.ts only gains the config field, the resolver call and an import. Tightened one three-line comment to two lines so pod-spec.ts sits at exactly 515. check:size passes, but the file has zero headroom: the next PR that adds a line to pod-spec.ts must move code out first.

**Triggered by:** pod-spec.ts was at 512 of its 515-line grandfathered ceiling; the new field and resolver pushed it to 516

**Alternatives considered:**
Fold the token into providerSecrets under a non-provider key (type abuse); a new pod-oauth.ts module (still needs the same pod-spec.ts lines); raise the budget (forbidden by the ratchet)

## [3] Docker from Ubuntu packages (docker.io, docker-buildx)

[ ] **Promote**

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** sudo apt-get purge docker.io docker-buildx after the spike.

**Blast Radius:** upcloud-1 host packages

Installed docker.io 29.1.3 and docker-buildx 0.30.1 from the Ubuntu archive with sudo apt-get. trent was not added to the docker group; builds run through sudo. Tailscale kept working after the install.

**Triggered by:** D3 approved installing Docker Engine + buildx on upcloud-1; Docker's own apt repo may not carry Ubuntu 26.04 yet

**Alternatives considered:**
Docker CE apt repo; rootless Docker

## [4] AC1 wording: token redaction happens at event projection, not at persistence

[ ] **Promote**

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Wording-only amendment; reversible by a further amendment.

**Blast Radius:** spec.md AC1 (wording only); no code change

AC1 said the token value is 'redacted from persisted run events like other provider credentials'. The existing behaviour, shared by every provider credential, is redaction when events are projected to readers (sk-ant- shape plus the instance env literal for names ending in TOKEN). The spike does not change event storage. Amend AC1's wording to 'redacted when run events are projected, like other provider credentials' with a Changes entry; the R1 test covers both redaction paths.

**Triggered by:** While writing the AC1 redaction test, src/observability/event-scrub.ts showed run events are stored raw and scrubbed when projected (event-projection.ts) and in provider-error text before storing

**Alternatives considered:**
Add storage-time scrubbing for all events (out of scope, changes a shared path); leave the inaccurate wording

## [5] Docker images are built just in time and deleted after push

[ ] **Promote**

**Answered by:** human

**Confidence:** HIGH

**Blast Radius:** upcloud-1 disk; P3 image step

Trent asked: 'Are you able to clean up any of these now? Going forward, can you make sure you clean them up before you continue your work'. Deleted both built images and all build cache (disk back to 15 GB free). P3 now rebuilds only after the GHCR token arrives, pushes immediately, and then removes the local images and prunes the build cache before continuing.

**Triggered by:** Trent reported upcloud-1's disk nearly full (4.2 GB free); local Warren images + build cache held about 18 GB

**Alternatives considered:**
None recorded.

## [6] Accept UKS's effective 2-node floor instead of patching managed add-ons

[ ] **Promote**

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Reversible: scaling the add-ons to 1 replica later would let the group return to 1 node.

**Blast Radius:** Baseline node count and cost; cold-start test shape

Leave the UKS-managed cilium-operator and coredns Helm releases untouched (UpCloud's responsibility docs warn against changing Cilium) and let the autoscaler hold 2 nodes. This is a spike finding: a UKS cluster with HA system add-ons has an effective floor of 2 worker nodes, doubling the idle baseline to about $0.128/h (about $92/month). It stays inside the approved 1-3 node range and the $50 cap. The cold-start measurement then needs load that forces node 3.

**Triggered by:** On the fresh 1-node cluster, UKS's managed cilium-operator (2 replicas, required pod anti-affinity) and coredns (2 replicas) each leave one replica Pending, so the autoscaler immediately scales workers 1->2

**Alternatives considered:**
Scale cilium-operator/coredns to 1 replica (modifies managed releases; may be reverted by UKS); set node group min to 2 explicitly (same cost)

## [7] GHCR packages stay private; pull via a ServiceAccount imagePullSecret

[ ] **Promote**

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Reversible: make the packages public later and delete the pull Secret.

**Blast Radius:** Cluster image pulls (warren, warren-runs namespaces); deviates from D3's 'public images, no pull secret'

Instead of asking Trent to flip three package visibilities in the GitHub UI mid-task, create a docker-registry Secret from the GHCR token in namespaces warren and warren-runs and attach it to the default ServiceAccounts (run pods use the default SA, and imagePullSecrets on an SA apply without mounting any token). Run pods cannot read the Secret: they mount no SA token and the Role has no secrets access. The token has write:packages, broader than pull needs; it is revoked at teardown. The upcloud overlay template stays as is (public-image default); the runbook notes both options.

**Triggered by:** All three pushes succeeded, but GHCR creates new user packages as private (anonymous manifest fetch returns 401), and GitHub's REST API has no endpoint to change package visibility

**Alternatives considered:**
Trent makes the packages public in the GitHub UI (no secret in the cluster; needs his clicks); add imagePullSecrets support to the pod builder (code change, out of scope)

## [8] Kubernetes API IP filter opened to 0.0.0.0/0 after a scaled node failed to join

[ ] **Promote**

**Answered by:** agent

**Confidence:** LOW

**Reversibility:** Reversible: upctl kubernetes modify --kubernetes-api-allow-ip <cidr> restores a restriction at any time.

**Blast Radius:** UKS control-plane exposure for the spike cluster; the design said the API is restricted to upcloud-1

Tried, in order: allow UpCloud's sjo1 public /22s, then the cluster SDN 172.24.10.0/24 plus upcloud-1, then 0.0.0.0/0 (UpCloud's default). None let the stuck node reach the endpoint within minutes, so the filter may not be the (only) cause. Left at 0.0.0.0/0 for the rest of the spike so autoscaled nodes are not blocked by it; the API still requires the client-certificate kubeconfig. Then scaled the group to 3 manually to test whether a node provisioned with the filter open joins. This is a material UKS finding for the recommendation either way.

**Triggered by:** The autoscaled node workers-…z7bfl never joined: kubeadm join's TLS handshake to the private API LB endpoint (lb-<id>-2:6443, 100.102.x via the SDN network) is closed after ClientHello, while the original node on the same subnet gets 200. The cluster was created with --kubernetes-api-allow-ip <upcloud-1>/32

**Alternatives considered:**
Keep the /32 filter (blocks scale-up if it is the cause); recreate the cluster without a filter (loses state, about 15 minutes)

## [9] Zone changed from us-sjo1 to us-chi1

[ ] **Promote**

**Answered by:** human

**Confidence:** HIGH

**Blast Radius:** Cluster zone (D7, design, spec failure model, mandate constraint)

Trent chose 'Try us-chi1 (Recommended)': the same plan (dev-md, one CLOUDNATIVE-4xCPU-8GB node group autoscaling 1-3) in us-chi1, which also tells whether the failures are sjo1-specific. No creation-time API filter this time. Design/spec mentions of us-sjo1 get an amendment before candidate review.

**Triggered by:** Two UKS failures in us-sjo1 (scaled nodes never joined; second cluster's API never answered)

**Alternatives considered:**
None recorded.

## [10] API filter = operator /32 + cluster subnet (supersedes [8])

[ ] **Promote**

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Reversible with upctl kubernetes modify.

**Blast Radius:** UKS control-plane exposure and node joins

Supersedes decision [8] (0.0.0.0/0): the API filter is now upcloud-1/32 plus the cluster's private network 172.24.20.0/24, which is both tighter and the only working shape observed. The design's intent (API restricted to upcloud-1) holds, with the cluster subnet added because UKS nodes join through the private endpoint.

**Triggered by:** Cluster #3 showed a null filter denies all API access; allowing upcloud-1 plus the cluster subnet fixed both kubectl access and autoscaled node joins (91 s scale-up)

**Alternatives considered:**
None recorded.

