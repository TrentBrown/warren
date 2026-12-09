# Issues - tb-warren-steer

**Feature:** `tb-warren-steer`
**Spec:** [`spec.md`](spec.md)
**Plan:** [`plan.md`](plan.md)
**Created:** 2026-12-08

Operational task breakdown derived from the plan.

## I-1 - Steer vocabulary, storage and migrations

- **Status:** done
- **Estimate:** 2h
- **Plan steps:** P1
- **Rubric criteria:** R5, R8
- **Depends on:** none
- **PR:** #29

Wire module, both table definitions, run workflow column, repo, ID prefix,
generated migrations with RLS, drift test.

## I-2 - Steer domain

- **Status:** done
- **Estimate:** 4h
- **Plan steps:** P2
- **Rubric criteria:** R1, R2, R3, R4, R9
- **Depends on:** I-1
- **PR:** #29

Parse, resolve, compose, deliver, refuse and record; tests on both dialects.

## I-3 - HTTP routes, events and run workflow tag

- **Status:** done
- **Estimate:** 3h
- **Plan steps:** P3
- **Rubric criteria:** R1, R2, R5, R6
- **Depends on:** I-2
- **PR:** #29

Steer and list handlers, event payloads and public projection, dispatch
`workflowId`, retries.

## I-4 - Coordinator feed

- **Status:** done
- **Estimate:** 1h
- **Plan steps:** P4
- **Rubric criteria:** R6
- **Depends on:** I-1
- **PR:** #29

Worker `steers` summaries and the steer-count fingerprint.

## I-5 - SDK and CLI

- **Status:** done
- **Estimate:** 3h
- **Plan steps:** P5
- **Rubric criteria:** R7
- **Depends on:** I-3
- **PR:** #29

`warren steer`, `warren steers`, `warren run --workflow`, JSON contract,
goldens and CLI reference.

## I-6 - Generated docs and design record

- **Status:** done
- **Estimate:** 1h
- **Plan steps:** P6
- **Rubric criteria:** R8
- **Depends on:** I-3, I-5
- **PR:** #29

## I-7 - GateReeve follow-up issue

- **Status:** done
- **Estimate:** 15m
- **Plan steps:** P7
- **Rubric criteria:** R8
- **Depends on:** none
- **PR:** #29

## I-8 - R9 evidence for the changed steer acceptance scenarios

- **Status:** done
- **Estimate:** 1h
- **Plan steps:** P8
- **Rubric criteria:** R9
- **Depends on:** I-2
- **PR:** #29

Scenario 07 now runs live with a Verification receipt. Scenario 38's
Warren-side path is covered by `src/steers/k8s-delivery.test.ts`, and its
live K8s run is listed in the PR as pending manual verification.
