# Plan - tb-coordinator-skill

**Feature:** `tb-coordinator-skill`
**Spec:** [`spec.md`](spec.md)
**Design:** [`design.md`](design.md)
**Interview:** [`interview.md`](interview.md)
**Created:** 2026-12-08

## Inputs

- `spec.md` controls scope, required behavior, and rubric mapping.
- `design.md` supplies the chosen architecture, constraints, and boundaries.
- `interview.md` supplies supporting examples, rationale, references, and edge cases.

## Strategy

The change adds files and touches no `src/` file. The plugin source goes in
`plugin-src/` in GateReeve's layout; `scripts/build-plugins.ts` writes the
committed marketplace tree and its `--check` mode rides in `lint`. The skill
is short and command-first; two POSIX shell helpers sit next to it. A static
check, run by its test in `bun test`, keeps every command line in the skill
and the doc true to the commander program. A harness smoke script proves
both harnesses load the plugin under throwaway homes. Order: plugin source
and generator, then the skill and helpers with their tests, then the static
check, then the smoke script, then the doc and index links, then the gate
run and the smoke run. Draft PR #33 opened right after the first green
gate, before spec review round 4 and before boundary review round 1. Every
later review round runs against the open PR, with the same check arguments
each round.

## Steps

- **P1. Source and generator.** `plugin-src/catalogs/*`, the two manifests,
  the shared README; `scripts/build-plugins.ts` (`gen:plugins`,
  `gen:plugins:check`) with a test; `gen:plugins:check` in `lint`; AGENTS.md
  line. (R1)
- **P2. Skill and helpers.** `SKILL.md`; `scripts/dispatch.sh` and
  `scripts/wait-workflow.sh` with tests that use stubs on `PATH`. (R3 to R8)
- **P3. Static check.** `scripts/check-coordinator-plugin.ts` and its test,
  including the planted-defect cases. (R1, R9)
- **P4. Harness smoke.** `scripts/smoke-coordinator-plugin.ts`
  (`smoke:coordinator-plugin`) and a unit test of its skip and fail logic.
  (R2)
- **P5. Doc.** `docs/coordinator-skill.md`, links from `docs/README.md` and
  the plugin README, a CHANGELOG `Unreleased` line. (R10)
- **P6. Verification.** `bun run gen:plugins`, `bun run check:all --bail`,
  `bun run smoke:coordinator-plugin --require-both`. (R2, R11)
- **P7. Follow-ups.** File: `warren run --detach`; `warren questions`
  (list, show, answer); GateReeve dispatch passing `coordinatorId` (comment
  on TrentBrown/gatereeve#267).

- **P8. PR and reports.** Push and open the PR before boundary review
  round 1. Send the manager thread a `t3_thread_send` report at each of the
  seven mandated states the run reaches: `ready-pr`, `done`, `merged`,
  `parked`, `question`, `failed`, `blocked`. At `ready-pr`, comment the PR
  link on warren#32 (no tailnet host, no secret). This run stops at a ready,
  unmerged PR, so `merged` arrives only if the human later merges and tells
  the run.

## Verification

- Focused: `bun test scripts/build-plugins.test.ts
  scripts/check-coordinator-plugin.test.ts scripts/coordinator-helpers.test.ts
  scripts/smoke-coordinator-plugin.test.ts`.
- Static: `bun run lint`, `bun run typecheck`.
- Final: `bun run check:all --bail` once on the final inputs.
- Harness: `bun run smoke:coordinator-plugin --require-both` on this machine
  (Claude Code 2.1.333, Codex 0.172.0), output quoted in the PR.
