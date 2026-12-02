# Issues - spike/upcloud-k8s

**Feature:** `spike/upcloud-k8s`
**Spec:** [`spec.md`](spec.md)
**Plan:** [`plan.md`](plan.md)
**Created:** 2026-12-02

Operational task breakdown derived from the plan. Tracker issue: GitHub
TrentBrown/warren#1.

## I-1 - Forward the subscription token to k8s run pods

- **Status:** done (review pending)
- **Estimate:** 2h
- **Plan steps:** P1
- **Rubric criteria:** R1
- **Depends on:** none
- **PR:** -

Optional `CLAUDE_CODE_OAUTH_TOKEN` secretKeyRef in the agent container, with
tests and secrets docs.

## I-2 - UpCloud overlay

- **Status:** done (review pending)
- **Estimate:** 1.5h
- **Plan steps:** P2
- **Rubric criteria:** R2
- **Depends on:** I-1
- **PR:** -

Placeholder-only `deploy/k8s/overlays/upcloud/`, gitignored `upcloud-live/`,
render check.

## I-3 - Images and test repo

- **Status:** in progress (test repo created; images were built, then deleted at Trent's request to free upcloud-1's disk. Rebuild only once the GHCR token is in hand, push immediately, then delete the local images and build cache)
- **Estimate:** 1.5h
- **Plan steps:** P3, P4
- **Rubric criteria:** none (supporting)
- **Depends on:** I-1
- **PR:** -

Docker on upcloud-1, three public GHCR images at the branch SHA, private test
repo with `.warren/config.yaml`.

## I-4 - Cluster, deploy and console (billed)

- **Status:** open
- **Estimate:** 3h
- **Plan steps:** P5, P6, P7
- **Rubric criteria:** R3, R5, R6
- **Depends on:** I-2, I-3, Trent's go-ahead on cost
- **PR:** -

Network, `dev-md` cluster, autoscaler, Warren + Postgres, Tailscale operator.

## I-5 - End-to-end run and isolation

- **Status:** open
- **Estimate:** 2h
- **Plan steps:** P8, P9
- **Rubric criteria:** R3, R5
- **Depends on:** I-4
- **PR:** -

## I-6 - Latency, density and scale-down

- **Status:** open
- **Estimate:** 3h
- **Plan steps:** P10, P11
- **Rubric criteria:** R4
- **Depends on:** I-5
- **PR:** -

## I-7 - gVisor timebox

- **Status:** open
- **Estimate:** 2h (timebox)
- **Plan steps:** P12
- **Rubric criteria:** R5
- **Depends on:** I-5
- **PR:** -

## I-8 - Teardown, spend, runbook, recommendation and PR

- **Status:** open
- **Estimate:** 2.5h
- **Plan steps:** P13, P14, P15
- **Rubric criteria:** R6, R7
- **Depends on:** I-6, I-7
- **PR:** -
