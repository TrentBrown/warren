# Plan - tb-relay-image-pull

**Feature:** tb-relay-image-pull
**Created:** 2026-12-20

## Inputs

Use [spec](spec.md), [design](design.md) and [interview](interview.md) in that order.

## Strategy

Exercise the existing raw CLI and pure renderer with synthetic inputs. Limit production edits to the relay schema and Pod builder. Keep manual approvals separate from offline proof.

## Steps

- **P1.** Test omission, each opt-in, malformed raw input, image boundaries, worker admission and client isolation in scripts/uks/remote. **Advances:** R1, R2, R3.
- **P2.** Extend relay-input.ts and relay-pod.ts. Recheck focused tests and validate a synthetic Deployment against Kubernetes OpenAPI offline. **Advances:** R1, R2, R3.
- **P3.** Update docs/external-relay.md with access, quotas, lifecycle and a two-node validation checklist. Review the diff for scope and public safety. **Advances:** R4, R5.

## Verification

Use focused Bun tests, offline schema checks, the repository pre-commit gate, GateReeve verification and independent reviews, then hosted checks. Record limitations and retain the separate private review envelope outside delivery. Leave merge and live operations pending.
