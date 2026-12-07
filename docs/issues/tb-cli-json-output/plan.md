# Plan - tb-cli-json-output

**Feature:** `tb-cli-json-output`
**Spec:** [`spec.md`](spec.md)
**Design:** [`design.md`](design.md)
**Interview:** [`interview.md`](interview.md)
**Created:** 2026-12-07

## Inputs

- `spec.md` controls scope, required behavior, and rubric mapping.
- `design.md` supplies the chosen architecture, constraints, and boundaries.
- `interview.md` supplies supporting examples, rationale, references, and edge cases.

## Strategy

Build the contract core first (records, emit helpers, cursor), route the two
shared output helpers (`writeResult`, `commandFailure`) through it so most
one-shot commands conform at once, then convert the commands with their own
output paths, then document and enforce. Keep `main.ts` and
`register-run-commands.ts` edits small: wiring moves to new modules.

## Steps

- **P1.** `src/cli/json-contract.ts` (schema, record types and builders,
  error-code rule, `JSON_CONTRACT`); `output.ts` record helpers,
  `usageFailure`, `CliContext.command`; `writeResult`/`commandFailure` emit
  records in json mode. **Advances:** R2, R4.
- **P2.** `src/cli/output-mode.ts`: global `--json`, conflict check (global
  and `plan` subcommand `--output`), command path capture, error records for
  commander parse failures and unexpected throws; `main.ts` calls it.
  **Advances:** R1, R4.
- **P3.** `src/cli/tail-cursor.ts`, the SDK `limit` option, and `tail` on the
  bounded-page reader in all modes with `--after` and terminal records.
  **Advances:** R5, R6, R7.
- **P4.** `run` and `plan run`/`plan cancel`/`plan status`/`plan list` json
  branches with cursors and progress records; `plan --output json`.
  **Advances:** R3, R8.
- **P5.** Remaining commands: `projects`, `doctor` (both), `db
  migrate-to-postgres`, `db scrub-events`, `serve` and `up` (silent server log
  in json mode, no wizard or browser), `add-project`, `login`, `init`,
  `config migrate`, and action-level usage errors in `main.ts` and
  `register-run-commands.ts`. **Advances:** R3, R4, R9.
- **P6.** Contract in `src/cli/reference.ts` (rules row, per-command lines),
  `docs/cli-json-output.md`, prime `jsonContract` and `coordinate` workflow,
  regenerated `docs/cli-reference.md` and prime golden; coverage tests.
  **Advances:** R10.
- **P7.** Conformance test over the 20 commands; file the server defect issue;
  PR release note. **Advances:** R2, R3, R11.

## Verification

- Focused tests per step; `bun run lint`, `bun run typecheck` while iterating.
- Scope check: `git diff --name-only origin/main...HEAD`. **Advances:** R11.
- **Final step:** `bun run check:all --bail` (R12), then full rubric evaluation
  and the completion report.
