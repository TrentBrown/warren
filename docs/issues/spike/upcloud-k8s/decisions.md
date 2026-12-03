# Decisions - spike/upcloud-k8s

**Feature start:** 2026-12-02

Permanent record of decisions promoted from `scratchpad.md`.

## Human authority records (observed instructions)

These are Trent's own answers, given through the harness question tool during the
run. They are also recorded in the GateReeve run store as `run.continue` /
`human.decide` events.

### H1 — Go-ahead for billed UpCloud resources (2026-12-02)

- **Question:** "Do you approve creating these UpCloud resources and continuing
  the goal run? If yes, I'll request the credentials one secret card at a time."
  The plan shown: SDN network, `dev-md` cluster in `us-sjo1`, one
  `CLOUDNATIVE-4xCPU-8GB` node group autoscaling 1–3 with the UpCloud
  autoscaler, about $0.064/h per node, under $10 expected, all torn down at the
  end.
- **Answer:** "Approve and continue".
- **Scope applied:** clusters #1 and #2 (`us-sjo1`) were created under this
  go-ahead; cluster #2 was a same-plan recreate after cluster #1 could not add
  nodes. Cluster #3 (`us-chi1`) was created under H2.

### H2 — Zone change to us-chi1 (2026-12-02)

- **Question:** how to continue after two UKS failures in `us-sjo1`.
- **Answer:** "Try us-chi1 (Recommended)" — "Same plan in us-chi1 … It amends
  the zone constraint."

### H3 — Credentials (2026-12-02)

Trent supplied each credential through the secret card (the harness
`request_secret` tool), one card per credential: UpCloud API token, GHCR
`write:packages` PAT, a fine-grained PAT scoped to the test repo, and a
`claude setup-token` token. He declined the Tailscale OAuth card (spec C3).

### H4 — Spec amendment C1–C7 (2026-12-03)

- **Answer:** "Approve C1–C7 (Recommended)", recorded as a human `amend`
  decision with implementation authority, and used to re-record the goal
  mandate with the zone `us-chi1`.

## Promoted agent decisions

Scratchpad entries [1]–[10] stand as recorded there (agent decisions, each with
alternatives and reversibility); [5] and [9] are human. None is superseded except
[8], which [10] supersedes.

### H5 — R3 amended to the observed lifecycle (2026-12-03)

- **Question:** close the last blocker by amending R3's pass column, re-running
  on a new billed cluster, or leaving the PR as a draft.
- **Answer:** "Amend R3 (Recommended)", recorded as a human `amend` decision
  (spec Changes C8) with implementation authority.

### H6 — First-hand confirmation of the pre-spend approval and credentials (2026-12-03)

- **Question:** confirm that before any UpCloud spend Trent approved the shown
  plan (upctl network and `dev-md` cluster commands, `CLOUDNATIVE-4xCPU-8GB`
  autoscaling 1–3, about $0.064/h per node, under $10 expected) and that he
  supplied the UpCloud token, GHCR PAT, repo-scoped PAT and setup-token himself
  through the secret cards, declining the Tailscale card.
- **Answer:** "Yes, I confirm both" (run store `goal-continue-5`).
