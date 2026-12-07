# Spec - tb-cli-json-output

**Feature:** `tb-cli-json-output`
**Created:** 2026-12-07

## Summary

Every `warren` command accepts `--json` and then prints NDJSON records in the
`warren.cli/v1` shape described in [design.md](design.md): results, errors,
run events and progress, with exit codes unchanged. `warren tail` resumes from
an opaque `--after <cursor>` and reports the cursor it reached. The contract is
written down in the regenerated `docs/cli-reference.md` (rules in the `--json`
global option row, one `--json` line per command), rendered through
`src/cli/reference.ts` from `src/cli/json-contract.ts`; the generator script is
unchanged. `docs/cli-json-output.md` adds a guide with examples. Scope is the CLI
(`src/cli`), the SDK (`src/client`) and docs; no server or schema change.

## Definition of Done

The global Definition of Done in the software development workflow applies.
It is `resources/protocol/DEFINITION-OF-DONE.md` in the workflow plugin, and
boundary reviewers receive it with the review packet. Project-specific items:

- `bun run check:all --bail` passes on the candidate (12/12 gates), including
  `gen:cli-ref:check`, the file-size budget and the cognitive-complexity rule.
- `CHANGELOG.md` `[Unreleased]` records the new flag, the cursor and the
  changed `--output json` shape.

## Failure model

Handled conditions:
- F1. Any command run with `--json` (before or after the subcommand) or with
  `--output json`: success, a non-success terminal run state, a server error
  envelope, an unreachable server, a rejected token, a usage error raised by an
  action, and a commander parse error (unknown flag, missing argument, invalid
  `--output`).
- F2. `--json` combined with `--output ndjson` or `--output pretty`.
- F3. `tail` given `--after` with a valid cursor, a bare seq, a malformed value,
  or together with `--from-seq`; streams that end normally, are detached with
  SIGINT, or fail mid-stream; backlogs larger than one page in `--no-follow`.
- F4. Two or more events of one run sharing a `seq`, delivered in any `id`
  order, including at a `--no-follow` page boundary.
- F5. `serve` and `up` booting the in-process server, whose logger writes to
  stdout, with `WARREN_LOG_LEVEL` unset, `silent`, or another level.

Outside the model, the feature detects and refuses with a clear error, never a
silent best effort:
- A malformed `--after` cursor is a usage error record (exit 2), never treated
  as "from the start".
- A process killed with SIGKILL prints no terminal record; the last `event`
  record's `cursor` is the resume point.
- An event the server never delivers cannot be emitted: the server's follow
  stream drops a live event whose `seq` equals one it already sent
  (pre-existing server behavior, filed as a follow-up).
- `serve --json`/`up --json` with a non-silent `WARREN_LOG_LEVEL` set are
  refused with a usage error record (exit 2), never run with mixed stdout.
- A `--no-follow` page in which every event was already emitted (more events
  sharing one `seq` than the page size) ends with an error record instead of
  looping.
- `--help` and `--version` print commander text and are outside the contract.

## Acceptance Criteria

- **AC1.** `--json` is a global flag accepted before or after the subcommand
  and equals `--output json`; `--json` with any explicitly given `--output`
  other than `json` (global or on a `plan` subcommand) exits 2 with an
  `error` record. Without `--json`/`--output json`, stdout of every
  command is unchanged.
- **AC2.** In json mode every stdout line written by the CLI is one compact JSON
  object with `schema: "warren.cli/v1"`, a `type` of `result`, `error`,
  `event` or `progress`, and the full `command` path.
- **AC3.** Each of the 20 non-group commands in `docs/cli-reference.md` (every runnable
  command) emits the records listed for it in the design's per-command table,
  ending with exactly one terminal record (`result` or `error`) whenever the
  process exits normally.
- **AC4.** Failures in json mode end with an `error` record carrying
  `error.code`, `error.message`, optional `error.hint` and `exitCode`, where
  `exitCode` equals the process exit code from the unchanged warren-b61e
  table (0, 1, 2, 3, 4, 130). This covers action usage errors, server errors,
  unreachable servers, rejected tokens and commander parse errors.
- **AC5.** `warren tail --json` prints one `event` record per run event with
  `runId`, `cursor` (`"<seq>:<id>"`) and the unchanged event as `data`, then a
  terminal record carrying `cursor` (last emitted, else the `--after` value,
  else `null`); a SIGINT detach ends with a `result` (`detached: true`, exit
  130) and a stream failure with an `error` record.
- **AC6.** `warren tail --after <cursor>` resumes with no missing and no
  repeated events among the events the server delivers, including when
  several events share the cursor's `seq` and arrive in any `id` order;
  `--after <seq>` equals `--from-seq <seq>`; a malformed cursor, or `--after`
  with `--from-seq`, exits 2.
- **AC7.** `warren tail --no-follow` drains backlogs longer than one page by
  paging with the SDK's new optional `limit` option on `streamRunEvents`,
  without losing events that share a `seq` across a page boundary.
- **AC7a.** `serve --json` and `up --json` print only contract records on
  stdout: the in-process server boots with `WARREN_LOG_LEVEL=silent` when the
  variable is unset, and json mode exits 2 with an error record when it is set
  to a level other than `silent`.
- **AC8.** `run` and `plan run` event records carry cursors accepted by
  `warren tail --after`; `run --json` emits a `progress` `spawned` record with
  the run id before any event.
- **AC9.** The regenerated `docs/cli-reference.md` (unchanged generator)
  contains the contract: the `--json` global option row states the record
  shape, the four record types and their fields, the terminal-record rule, the
  error-code rule and that exit codes are unchanged; every runnable command has
  a "`--json`:" line naming its records and `result` data; `tail` documents
  `--after`, the cursor and its resume rule. `--help` output is not changed by
  these additions. `docs/cli-json-output.md` gives example sessions and the
  steps for adding a command. A test fails when a program command lacks a
  `JSON_CONTRACT` entry or an entry names no command. `warren prime` includes
  the contract.
- **AC10.** The change touches only `src/cli/**`, `src/client/**`, `docs/**`
  and `CHANGELOG.md`; no `src/server/**`, `src/db/**`, `scripts/**` or
  migrations. No `runs` command is added.
- **AC11.** `bun run check:all --bail` passes on the candidate.

## Rubric

A row that can only be checked after merge (release, deployment or live
acceptance) starts its criterion with `After merge:`. Boundary reviews leave
such rows out.

| # | Criterion | Pass | Fail | Evidence |
|---|-----------|------|------|----------|
| R1 | AC1: `--json` placement, equivalence and conflict handling; default output unchanged | Tests show `--json` before and after the subcommand selects json mode, `--json --output pretty` (global and after a `plan` subcommand) exits 2 with an error record, and existing default-mode tests pass unmodified | Any placement ignored, conflict accepted, or a default-mode test changed to fit new output | `src/cli/output-mode.test.ts`; unchanged default-mode tests in the suite |
| R2 | AC2: record envelope | The conformance test parses every json-mode stdout line from all 20 commands, and the command unit tests parse their json-mode lines; each line has `schema`, `type` and `command` | A line that is not a v1 record | `src/cli/json-conformance.test.ts`, command unit tests |
| R3 | AC3: per-command records and exactly one terminal record | The conformance test runs each of the 20 commands in json mode through the real program on a fast-failing input and finds exactly one terminal record, last; command unit tests show each command's success-path records match the design table | A command missing from either test, or zero or two terminal records | `src/cli/json-conformance.test.ts`, command unit tests |
| R4 | AC4: error records and exit codes | Tests cover exit codes 1, 2, 3 and 4 and 130 in json mode with `exitCode` equal to the returned code, including a commander parse error | A failure path without an error record, or an exit code that differs from the warren-b61e table | `src/cli/json-contract.test.ts`, `src/cli/output-mode.test.ts`, command tests |
| R5 | AC5: tail records and terminal cursor | Tests show event records with cursors and terminal records for completed, detached and failed streams, each carrying the expected `cursor` | A terminal path without `cursor`, or a wrong cursor value | `src/cli/commands/tail.test.ts` |
| R6 | AC6: resume without gaps or repeats | A test splits event lists containing three events sharing a `seq`, in ascending and in reversed `id` order, at each position, resumes with the reported cursor, and gets exactly the original list; malformed and conflicting flags exit 2 | Any split position or order that loses or repeats an event | `src/cli/tail-cursor.test.ts`, `src/cli/commands/tail.test.ts` |
| R7 | AC7: `--no-follow` paging | A test with a backlog of more than two pages, with a shared `seq` across a page boundary, shows every event emitted exactly once and `limit`/`sinceSeq` sent per page; a page of only already-emitted events ends with an error record | Events lost, repeated, or a loop | `src/cli/commands/tail.test.ts`, `src/client/client.test.ts` |
| R7a | AC7a: clean stdout for `serve`/`up` | Tests show the boot env carries `WARREN_LOG_LEVEL=silent` in json mode when unset, keeps `silent`, and a non-silent value exits 2 with an error record before boot | Server boots with a non-silent level in json mode | `src/cli/commands/serve.test.ts`, `src/cli/commands/up.test.ts` |
| R8 | AC8: `run` and `plan run` cursors and `spawned` record | Tests show `progress` `spawned` before events and cursors on event records | Missing record or cursor | `src/cli/commands/run.test.ts`, `src/cli/commands/plan-run.test.ts` |
| R9 | AC9: contract written down and enforced | Regenerated `docs/cli-reference.md` has the rules row, a `--json` line under all 20 runnable commands and the cursor under `tail`; `gen:cli-ref:check` passes; `--help` text has no contract lines; a test fails when a command lacks a contract entry or an entry is orphaned; `docs/cli-json-output.md` exists with examples; prime golden includes the contract | A missing piece, stale reference, or no enforcement test | `docs/cli-reference.md`, `docs/cli-json-output.md`, `src/cli/json-contract.test.ts`, `src/cli/reference.test.ts`, prime golden |
| R10 | AC10: scope | `git diff --name-only origin/main...HEAD` lists only allowed paths and no `runs` command exists | A server, db, scripts or migration path changed, or a `runs` command added | Verification check output |
| R11 | AC11: full gate | `bun run check:all --bail` reports 12/12 gates passed on the candidate | Any gate fails | Verification receipt |

## Changes

Append spec amendments here. Do not remove or weaken original criteria.
