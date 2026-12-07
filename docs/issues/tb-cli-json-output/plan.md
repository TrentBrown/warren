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

- **P1.** `src/cli/json-contract.ts`: schema constant, record types, emit
  helpers, error-code mapping, usage-error helper; `CliContext.command`.
  `writeResult` and `commandFailure` emit records in json mode. **Advances:** R2, R4.
- **P2.** `src/cli/output-mode.ts`: global `--json`, conflict check, command
  path capture, commander parse-error record from argv; `main.ts` calls it.
  **Advances:** R1, R4.
- **P3.** `src/cli/tail-cursor.ts` and `tail` rewrite: event records with
  cursors, `--after`, terminal records, `--no-follow` paging; SDK `limit`.
  **Advances:** R5, R6, R7.
- **P4.** `run` and `plan run`/`plan cancel`/`plan status`/`plan list` json
  branches with cursors and progress records. **Advances:** R3, R8.
- **P5.** Remaining commands: `projects`, `doctor` (both), `db migrate-to-postgres`,
  `db scrub-events`, `serve` and `up` (silent server log in json mode),
  `add-project`, `login`, `init`,
  `config migrate`, action-level usage errors in `main.ts` and
  `register-run-commands.ts`. **Advances:** R3, R4, R7a.
- **P6.** `JSON_CONTRACT` table, `docs/cli-json-output.md`, the `--json`
  flag description pointing at it, prime contract and workflow, regenerated
  `docs/cli-reference.md` (generator unchanged) and prime golden; coverage
  test over the program, the table and the doc. **Advances:** R9.
- **P7.** Conformance test over all 20 commands; CHANGELOG. **Advances:** R2, R3, R10.

## Verification

- Focused tests per step; `bun run lint`, `bun run typecheck` while iterating.
- Scope check: `git diff --name-only origin/main...HEAD`. **Advances:** R10.
- **Final step:** `bun run check:all --bail` (R11), then full rubric evaluation
  and the completion report.
