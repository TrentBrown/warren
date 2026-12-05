# Branch Tracker - tb-warren-token-and-model

**Spec:** [`spec.md`](spec.md)
**Plan:** [`plan.md`](plan.md)
**Issues:** [`issues.md`](issues.md)
**Created:** 2026-12-04

## Rubric Status

| # | Criterion (short) | Status | Review | Notes |
|---|-------------------|--------|----|-------|
| R1 | workspace-init direct clone redaction | IN REVIEW | PR #12 | `workspace-init.redaction.test.ts`; I-1 |
| R2 | repo-cache fallback warning redaction | IN REVIEW | PR #12 | `workspace-init.redaction.test.ts`; I-1 |
| R3 | other FM2 sites redaction | IN REVIEW | PR #12 | per-site `*.redaction.test.ts`, `net-spawn.test.ts`; I-1 |
| R4 | `scrubSecretText` entry point | IN REVIEW | PR #12 | `event-scrub.text.test.ts`; I-1 |
| R5 | claude-code `--model` argv | IN REVIEW | PR #12 | `claude-code.model.test.ts`; I-2 |
| R6 | observed model recorded | IN REVIEW | PR #12 | `observed-model.test.ts`; I-2 |
| R7 | cost is the CLI's own figure | IN REVIEW | PR #12 | `observed-model.test.ts` bridge case; I-2 |
| R8 | CLI pin 2.1.329 with bump note | IN REVIEW | PR #12 | Dockerfiles; npm publish 2026-11-19; I-2 |
| R9 | gates and hosted CI | IN REVIEW | PR #12 | `check:all` 12/12 on each commit; CI pending; I-2 |
| R10 | issue comments | IN REVIEW | PR #12 | gatereeve#219, warren#6, warren#7 commented; I-2 |
| R11 | PR open, ready, base main, unmerged | IN REVIEW | PR #12 | I-2 |

## Pending manual verification

These cannot run in development or PR CI. Do them after merge, before relying
on the change in production.

1. **Agent image.** Build `deploy/docker/Dockerfile.agent` (deploy-gke builds
   it only after merge) and run `docker run --rm <image> claude --version`.
   Expect `2.1.329 (Claude Code)`. The root Dockerfile is built by the PR's
   `docker-build` job, and a throwaway `oven/bun:1.2` build of the CLI layer
   passed on 2026-12-04.
2. **Live model.** Dispatch a claude-code run with an explicit model, for
   example `warren run --model claude-opus-5-5 ...`. In the run's events,
   the `system`/`init` envelope's `model` must equal the requested model,
   and `GET /runs/:id` must report the same `model`.
3. **Default model.** Dispatch a claude-code run with no model override.
   `runs.model` must equal the init envelope's `model` (the CLI default),
   not the declared tier model, when the two differ.
4. **Clone failure log.** On a K8s cluster, dispatch against a repo URL that
   cannot resolve. `kubectl logs <pod> -c workspace-init` must show the
   failure with `[redacted]` in place of `x-access-token:<token>@`.

## Review Log

- 2026-12-04: PR #12 opened at `31f7d6a5`; local Verification PASS; dependency-scan PASS; paired boundary review round 1 started.
- 2026-12-04: Round 1 FAIL (codex REV-1..3, claude RV-1..4). Fixed: scrubbing in-pod git runner, finalize-entrypoint print, clone-apply push, governed-local test; CI plan adds docker-build and test:pg; evidence checks for R8/R10/R11; pending manual verification above.
- 2026-12-04: Round 2: claude-code PASS; codex FAIL on REV-3 (hosted ci-postgres outside the single-run CI qualification). Added an R9 evidence check that every hosted check on the PR head completed successfully (all workflows, ci-postgres included), re-run in the final Verification. Governed-local test now reaches the credentialed push (REV-4, low).
