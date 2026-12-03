# Pre-spend go-ahead and credential requests (2026-12-02)

Provenance: copied from the T3 Code tool results in the agent session for thread
"Warren: Spike: k8s runtime on UpCloud" (T3 `send_to_user` returns the exact text it
showed; `request_secret` returns the card outcome). The run-store authority receipt
(GateReeve events `goal-park-1` seq 10 and `goal-continue-1` seq 11) independently
records the park and Trent's answer. Credential values were never in the transcript.

## 1. Plan shown before any billed resource (T3 send_to_user, verbatim excerpt)

> **The run is parked on draft PR #2** (https://github.com/TrentBrown/warren/pull/2). P1 (the subscription-token code) and P2 (the UpCloud overlay) are committed, and all 12 gates passed. The private test repo exists. Next is the billed step, which needs your go-ahead:
>
> ```bash
> export UPCLOUD_TOKEN=<from secret card>
> upctl network create --name warren-uks-spike-net --zone us-sjo1 \
>   --ip-network address=172.24.10.0/24,dhcp=true,dhcp-default-route=false
> upctl kubernetes create --name warren-uks-spike --plan dev-md --zone us-sjo1 \
>   --network warren-uks-spike-net \
>   --node-group count=1,name=workers,plan=CLOUDNATIVE-4xCPU-8GB,storage-size=50,storage-tier=standard,ssh-key=~/.ssh/id_ed25519.pub \
>   --kubernetes-api-allow-ip <upcloud-1 public IPv4>/32 --wait=all
> upctl kubernetes config warren-uks-spike --write ~/.kube/uks-spike.yaml
> # then: UpCloud cluster-autoscaler in kube-system with --nodes=1:3:workers
> ```
>
> **Cost:** control plane, network, egress and per-node IPv4 $0; each node (`CLOUDNATIVE-4xCPU-8GB`, $37/mo) ≈ $0.055/h; each node's 50 GB standard disk ≈ $0.009/h; per node ≈ $0.064/h; PVCs (Warren 5 Gi + Postgres 10 Gi, maxiops) ≈ $0.007/h. No load balancer is created. Expected spike total is under $10. Worst case, if 3 nodes were accidentally left on for a week: about $32.
>
> **Credentials I'd then request**, one secret card each, at the step that needs it: 1. UpCloud API token … 2. Classic GitHub PAT with `write:packages` … 3. Fine-grained PAT scoped to `TrentBrown/warren-uks-spike-test` … 4. Tailscale OAuth client … 5. A `claude setup-token` token

Question asked next (harness question tool): "Do you approve creating these UpCloud
resources and continuing the goal run? If yes, I'll request the credentials one secret
card at a time." Answer: **"Approve and continue"** (run store `goal-continue-1`).

## 2. Secret-card requests (T3 request_secret) and outcomes

| # | Label | Delivery | Outcome |
|---|---|---|---|
| 1 | UpCloud API token | file | saved |
| 2 | GitHub classic PAT (write:packages) | file | saved |
| 3 | Fine-grained PAT for warren-uks-spike-test | file | saved |
| 4 | Tailscale OAuth client for the k8s operator (client_id + client_secret) | file | timed out |
| 5 | Tailscale OAuth client for the k8s operator (retry) | file | declined (spec C3) |
| 6 | Claude subscription token (claude setup-token) | file | saved |

Each card's reason text named the use and the revocation plan, for example card 1:
"upctl on upcloud-1 creates the spike's network and UKS cluster in us-sjo1, and the
in-cluster autoscaler scales nodes 1–3. A sub-account token is preferred. I store it only
in a 0600 file outside the repo and in a Kubernetes Secret, and it's revoked at teardown."

## 3. Zone change before cluster #3

Question after the us-sjo1 failures; answer **"Try us-chi1 (Recommended)"** (run store
`goal-continue-2`). Cluster #3 used the same plan in us-chi1.
