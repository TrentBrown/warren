# Spec - tb-cli-json-output

**Feature:** `tb-cli-json-output`
**Created:** 2026-12-07

## Summary

Every `warren` command accepts `--json` and then prints NDJSON records in the
`warren.cli/v1` shape from [design.md](design.md): `result`, `error`, `event`
and `progress` records, with exit codes unchanged. `warren tail` reads with
bounded pages, resumes from an opaque `--after <cursor>` and reports the cursor
it reached. The contract is written into the regenerated
`docs/cli-reference.md` through `src/cli/reference.ts` from
`src/cli/json-contract.ts`; `docs/cli-json-output.md` adds a guide. Scope is
the CLI (`src/cli`), the SDK (`src/client`) and docs; no server, schema,
script or CHANGELOG change.

## Definition of Done

The global Definition of Done in the software development workflow applies.
It is `resources/protocol/DEFINITION-OF-DONE.md` in the workflow plugin, and
boundary reviewers receive it with the review packet. Project-specific items:

- `bun run check:all --bail` passes on the candidate (12 of 12 gates),
  including `gen:cli-ref:check`, the file-size budget and the
  cognitive-complexity rule.
- The PR description carries the release note, including the changed
  `--output json` shape (interview Q20).
- The server `seq` allocation and follow-stream dedupe defect is filed as a
  GitHub issue and linked from the PR (interview Q24).

## Failure model

Handled conditions:
- F1. A command run with `--json` (before or after the subcommand) or with
  `--output json`: success, a non-success terminal run state, a server error
  envelope, an unreachable server, a rejected token, a usage error raised by an
  action, a commander parse error, or an unexpected throw.
- F2. `--json` combined with an explicitly given `--output` that is not
  `json`, globally or on a `plan` subcommand.
- F3. `tail` given `--after` with a valid cursor, a bare seq, a malformed
  value, or together with `--from-seq`; reads that end at a terminal run, are
  detached with SIGINT, or fail mid-read; backlogs longer than one page.
- F4. Two or more events of one run sharing a `seq`, delivered in ascending or
  descending `id` order, including across a page boundary.
- F5. A row committed late: stored after up to 16 newer seqs of the same run.
- F6. `serve` and `up` booting the in-process server, whose logger writes to
  stdout, with `WARREN_LOG_LEVEL` unset, `silent`, or another level.

Outside the model, the feature detects and refuses with a clear error, never a
silent best effort, with one accepted exception (the first item, Trent's
accepted bound, which by its nature cannot be detected):
- A malformed `--after` cursor is a usage error record (exit 2), never treated
  as "from the start".
- A row committed after 17 or more newer seqs of its run were stored is
  missed. This lies inside the bound Trent accepted ("16 or more may be
  missed", interview Q24): the window handles exactly 16 (F5). The contract
  states the bound.
- A process killed with SIGKILL prints no terminal record; the last `event`
  record's `cursor` is the resume point.
- `serve --json`/`up --json` with a non-silent `WARREN_LOG_LEVEL` are refused
  with a usage error record (exit 2) before boot.
- A page in which every row was already emitted (more rows inside the window
  than the page size) ends with an error record instead of looping.
- `--help` and `--version` print commander text and are outside the contract.
- `warren run` and `plan run` read the server follow stream, which drops one of
  two events sharing a `seq`; they are not resumable readers (filed server
  defect).

## Acceptance Criteria

- **AC1.** `--json` is a global flag accepted before or after the subcommand
  and equals `--output json`; a `plan` subcommand's own `--output` accepts
  `json` with the same meaning. `--json` together with an explicitly given
  non-json `--output` (global or on a `plan` subcommand) exits 2 with an
  `error` record. Outside json mode, the formats of the 20 runnable commands
  are unchanged; `tail` changes only its reader (AC7).
- **AC2.** In json mode each stdout line the CLI writes is one compact JSON
  object with `schema: "warren.cli/v1"`, a `type` of `result`, `error`,
  `event` or `progress`, and the full `command` path.
- **AC3.** Each of the 20 runnable commands emits the records the design's
  per-command table lists, and ends with exactly 1 terminal record (`result`
  or `error`) whenever the process exits normally.
- **AC4.** A command failure in json mode (the command could not do its job)
  ends with an `error` record carrying
  `error.code`, `error.message`, optional `error.hint` and `exitCode`, where
  `exitCode` equals the process exit code from the unchanged warren-b61e
  table (0, 1, 2, 3, 4, 130). This covers action usage errors, server errors,
  unreachable servers, rejected tokens, commander parse errors and unexpected
  throws. A successfully reported non-success state is not a command failure:
  `wait` or `run` observing a failed run, and `doctor` with a failed check, end
  with a `result` record and exit 1, as the design's records table says.
- **AC5.** `warren tail --json` prints 1 `event` record per run event with
  `runId`, `cursor` and the unchanged event as `data`, then a terminal record
  carrying `cursor` (last emitted, else the `--after` value, else `null`):
  `result` `{runId, cursor, events, follow, detached}` on a normal end or a
  SIGINT detach (exit 130), `error` on a read failure.
- **AC6.** `warren tail --after <cursor>` resumes with no missing and no
  repeated events, for events sharing a `seq` in ascending or descending `id`
  order and for a row committed late after up to 16 newer seqs (F5); `--after <seq>` equals
  `--from-seq <seq>`; a malformed cursor, or `--after` with `--from-seq`,
  exits 2.
- **AC7.** `warren tail` in all 3 modes reads with bounded pages
  (`streamRunEvents` with the SDK's new optional `limit`) instead of the
  follow stream: it drains pages until a short page, polls about once a
  second while the run is not terminal, and stops after a final drain that
  begins at least 1 poll interval after the run was first reported terminal
  (so a writer's in-flight insert can commit); with `--no-follow` it does 1
  drain. A row committed after `tail` ended is emitted by a later
  `tail --after` with the reported cursor when no more than 16 newer seqs were stored before it (AC6). Each mode keeps
  its per-event format.
- **AC8.** `run --json` emits a `progress` `spawned` record with the run id
  before its first `event` record and ends with a `result` (or an `error`
  `wait_timeout` record when the run is not terminal in time); `run` and
  `plan run` event records carry cursors that `warren tail --after` accepts.
- **AC9.** `serve --json` and `up --json` print only contract records on
  stdout: the in-process server boots with `WARREN_LOG_LEVEL=silent` when the
  variable is unset, and json mode exits 2 with an error record when it is set
  to a level other than `silent`. `up --json` skips the wizard and the
  browser.
- **AC10.** The regenerated `docs/cli-reference.md` (generator unchanged)
  contains the contract: the `--json` global option row states the record
  shape, the 4 record types and their fields, the terminal-record rule, the
  error-code rule and that exit codes are unchanged; each of the 20 runnable
  commands has a "`--json`:" line naming its records and `result` data; `tail`
  documents `--after`, the cursor and its bound. `--help` output carries none
  of these lines. `docs/cli-json-output.md` gives example sessions and the
  steps for adding a command. A test fails when a program command lacks a
  `JSON_CONTRACT` entry or an entry names no command. `warren prime` includes
  the contract.
- **AC11.** The change touches only `src/cli/**`, `src/client/**` and
  `docs/**`; no `src/server/**`, `src/db/**`, `scripts/**`, migrations or
  `CHANGELOG.md`. No `runs` command is added.
- **AC12.** `bun run check:all --bail` passes on the candidate.

## Rubric

A row that can only be checked after merge (release, deployment or live
acceptance) starts its criterion with `After merge:`. Boundary reviews leave
such rows out.

| # | Criterion | Pass | Fail | Evidence |
|---|-----------|------|------|----------|
| R1 | AC1: flag placement, equivalence, conflict; formats unchanged outside json mode | Tests show `--json` before and after the subcommand selects json mode, `plan --output json` selects it, `--json --output pretty` (global and after a `plan` subcommand) exits 2 with an error record, and pre-existing default-mode and pretty-mode tests pass without edits to their expected output | A placement ignored, a conflict accepted, or a pre-existing default-mode or pretty-mode expectation changed | `src/cli/output-mode.test.ts`; unchanged default-mode tests |
| R2 | AC2: record envelope | The conformance test parses each json-mode stdout line from the 20 commands, and the command unit tests parse theirs; each line has `schema`, `type` and `command` | A line that is not a v1 record | `src/cli/json-conformance.test.ts`, command unit tests |
| R3 | AC3: per-command records, exactly 1 terminal record | The conformance test runs the 20 commands in json mode through the real program on a fast-failing input and finds exactly 1 terminal record, last; command unit tests show success-path records match the design table | A command missing from the tests, 0 or 2 terminal records, or a success-path record whose `type`, `stage` or `data` fields differ from the design table | `src/cli/json-conformance.test.ts`, command unit tests |
| R4 | AC4: error records and exit codes | Tests cover exit codes 1, 2, 3 and 4 on `error` records, each with an `exitCode` field equal to the returned code, and a detached `tail` returning 130 with a `result` record (a `result` has no `exitCode` field), including a commander parse error and an unexpected throw; `error.code` is the error's own code where it has one (a server `not_found`, `warren_unreachable`, `wait_timeout`, `validation_error`) and `usage_error` or `command_failed` otherwise; `wait` on a failed run and `doctor` with a failed check end with a `result` and exit 1 | A command failure without an error record, a non-success state reported as an error record, an `error.code` that differs from that rule, or an exit code that differs from the warren-b61e table | `src/cli/output.test.ts`, `src/cli/output-mode.test.ts`, command tests |
| R5 | AC5: tail records and terminal cursor | Tests show event records with cursors and terminal records for completed, detached and failed reads, each carrying the expected `cursor` | A terminal path without `cursor`, or a wrong cursor value | `src/cli/commands/tail.test.ts` |
| R6 | AC6: resume without gaps or repeats | Tests split event lists holding 3 events that share a `seq`, in ascending and descending `id` order, at each position, resume through the cursor string, and get exactly the original set of event ids, each emitted once; a row committed late after exactly 16 newer seqs is emitted exactly once; malformed and conflicting flags exit 2 | A split position or order that loses or repeats an event (order among events sharing a `seq` is not checked), a late row after up to 16 newer seqs lost or repeated, or a malformed cursor or `--after` with `--from-seq` not exiting 2 | `src/cli/tail-cursor.test.ts`, `src/cli/commands/tail.test.ts` |
| R7 | AC7: bounded-page reader | Tests show `limit`/`sinceSeq` sent per page, a backlog of more than 2 pages with a shared `seq` across a page boundary emitted exactly once, polling until a terminal state, a final drain at least 1 poll interval after terminal that emits a row inserted during that interval, 1 drain with `--no-follow`, a stalled page ending with an error record, and the ndjson and pretty per-event formats | Events lost or repeated, a row inserted in the post-terminal interval missed, a loop, or a changed per-event format | `src/cli/commands/tail.test.ts`, `src/client/client.stream.test.ts` |
| R8 | AC8: `run` and `plan run` records | Tests show `progress` `spawned` before events, cursors on event records of both commands, the terminal `result`, and the `wait_timeout` error record | A missing record or cursor | `src/cli/commands/run.test.ts`, `src/cli/commands/plan-run.test.ts` |
| R9 | AC9: clean stdout for `serve`/`up` | Tests show the boot env carries `WARREN_LOG_LEVEL=silent` in json mode when unset, keeps `silent`, a non-silent value exits 2 with an error record before boot, `up --json` skips the wizard and browser, and each json-mode stdout line of both commands is a contract record | The server boots with a non-silent level in json mode, a non-silent value does not exit 2 before boot, a prompt runs, the browser opens, or a stdout line in json mode is not a contract record | `src/cli/commands/serve.test.ts`, `src/cli/commands/up.test.ts` |
| R10 | AC10: contract written down and enforced | Regenerated `docs/cli-reference.md` has the rules row, a `--json` line under the 20 runnable commands and the cursor under `tail`; `gen:cli-ref:check` passes; `--help` text has no contract lines; a test fails on a missing or orphaned contract entry; `docs/cli-json-output.md` exists with examples; the prime golden includes the contract | A missing piece, a stale reference, or no enforcement test | `docs/cli-reference.md`, `docs/cli-json-output.md`, `src/cli/json-contract.test.ts`, `src/cli/reference.test.ts`, prime golden |
| R11 | AC11: scope | `git diff --name-only origin/main...HEAD` lists only allowed paths and no `runs` command exists | A server, db, scripts, migration or CHANGELOG path changed, or a `runs` command added | Verification check output |
| R12 | AC12: full gate | `bun run check:all --bail` reports 12/12 gates passed on the candidate | A gate fails | Verification receipt |

## Changes

Append spec amendments here. Do not remove or weaken original criteria.
