# Branch Tracker - tb-warren-steer

**Spec:** [`spec.md`](spec.md)
**Plan:** [`plan.md`](plan.md)
**Issues:** [`issues.md`](issues.md)
**Created:** 2026-12-08

## Rubric Status

| # | Criterion (short) | Status | Review | Notes |
|---|-------------------|--------|----|-------|
| R1 | Delivered steers recorded and attributed | IMPLEMENTED | - | `src/steers/service.test.ts`, `runs.pause-resume.test.ts`, `steers.routes.test.ts` |
| R2 | Refusals store nothing | IMPLEMENTED | - | `src/steers/refusals.test.ts` (31 cases) |
| R3 | Scope change refused and filed | IMPLEMENTED | - | `src/steers/service.test.ts`, `steers.routes.test.ts` |
| R4 | Failed delivery recorded | IMPLEMENTED | - | `src/steers/service.test.ts` |
| R5 | List route and workflow tag | IMPLEMENTED | - | `steers.routes.test.ts`, `src/db/repos/steers.test.ts` (both dialects), retry tests |
| R6 | Events and coordinator feed | IMPLEMENTED | - | `event-projection.steer.test.ts`, `src/steers/coordinator-feed.test.ts` |
| R7 | CLI contract | IMPLEMENTED | - | `src/cli/commands/steer.test.ts`, `json-conformance.test.ts`, regenerated reference and prime goldens |
| R8 | Contracts, docs, migrations, follow-up | IMPLEMENTED | - | `docs/design/steering-authority.md`, regenerated docs, migrations 0060/0055 with RLS, TrentBrown/gatereeve#267 |
| R9 | Scope and existing behavior | IMPLEMENTED | - | No `src/ui/` change; capability rules unchanged |

## Review Log

Append pull-request review boundary entries here.
