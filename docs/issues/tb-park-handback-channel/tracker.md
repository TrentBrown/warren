# Branch Tracker - tb-park-handback-channel (Warren questions inbox)

**Spec:** [`spec.md`](spec.md)
**Plan:** [`plan.md`](plan.md)
**Issues:** [`issues.md`](issues.md)
**Created:** 2026-12-04

## Rubric Status

| # | Criterion (short) | Status | Review | Notes |
|---|-------------------|--------|----|-------|
| R1 | Capability and create | PASS (local) | - | P1-P4 / I-1, I-2; handler tests `questions.create-read`, `questions.edges`, `instance.test` |
| R2 | Reads | PASS (local) | - | P4 / I-2; `questions.create-read.test.ts` |
| R3 | Answer rules | PASS (local) | - | P3, P4 / I-2; `questions.answer.test.ts`, `questions.edges.test.ts` |
| R4 | Secret screen | PASS (local) | - | P3 / I-2; `secrets.test.ts` + route 422s; parity in `screenshots/contract-smoke.txt` |
| R5 | Withdraw and outcome | PASS (local) | - | P3, P4 / I-2; `questions.answer.test.ts`, `questions.outcome.test.ts`, `questions.edges.test.ts` |
| R6 | Authorization and console link | PASS (local) | - | P4 / I-2; `questions.auth.test.ts` |
| R7 | GateReeve client compatibility | PASS (local) | - | P7 / I-4; `screenshots/contract-smoke.txt` (ALL PASS) |
| R8 | Storage | PASS (local) | - | P2 / I-1; migrations 0058 / pg 0053, `check-rls`, `drift.test.ts`, `questions.test.ts` (repo) |
| R9 | Console list | PASS (local) | - | P5 / I-3; `screenshots/console-run.txt`, list/state/nav screenshots |
| R10 | Console question page | PASS (local) | - | P5, P7 / I-3, I-4; `screenshots/console-run.txt`, question-*.png |
| R11 | Responsive and themed | PASS (local) | - | P5, P7 / I-3, I-4; `screenshots/console-run.txt` scrollWidth lines, 390/1440 light/dark PNGs in `screenshots/` |
| R12 | Docs | PASS (local) | - | P4, P6 / I-2, I-4; `check:all` (gen:docs, gen:openapi, design-docs, prose) |
| R13 | Quality gate | PASS (local) | - | P7 / I-4; `check:all` 12/12 on commit hook; `test:pg` see Review Log |

## Review Log

Append pull-request review boundary entries here.

- 2026-12-05: local `bun run test:pg` (postgres:16 in Docker, Bun 1.3.14) on code commit 3a3d7c97: 8433 pass, 0 fail, including `QuestionsRepo (postgres)`. `check:all` 12/12 passed in the pre-commit hook for the same commit.
- 2026-12-05: on code commit c078542c: `check:all` 12/12 (pre-commit hook); `bun run check:ui-visual --build` 207 passed, 1 skipped (smoke + axe; goldens are CI-only); contract smoke ALL PASS and console run 27 PASS / 0 FAIL re-recorded on this commit. A first local ui-visual run caught an axe color-contrast failure on the light-theme state badge, fixed in c078542c.
- 2026-12-05: boundary review round 1 (Codex gpt-6-sol and Claude opus-5-5, high) failed on candidate 58989e3. Dispositions are in scratchpad W21. The evidence files committed earlier were recorded on c078542. From round 2 on, the contract smoke (`evidence/run-contract-smoke.sh`) and the console run (`evidence/run-console.sh`) run as runner checks bound to each candidate.
