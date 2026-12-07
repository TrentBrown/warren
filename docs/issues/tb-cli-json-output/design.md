# Design - tb-cli-json-output

**Status:** draft

Source: TrentBrown/warren#22, part of #21 (CLI parity). Interview:
[interview.md](interview.md). Every decision there was answered by the agent
under goal autonomy.

## Problem

A coordinating agent (Claude Code, Codex, CI, a T3 manager thread) should drive
Warren workers through the `warren` CLI alone. Today it cannot rely on the
output:

- `--output json` is honored by some commands and ignored by others
  (`projects`, `plan status`, `plan list`, `doctor` print NDJSON rows; `plan`
  commands accept only `ndjson|pretty`; `serve` and `up` print text).
- Errors are human text on stderr only.
- `warren tail` can replay from a `seq` but never reports where it stopped, and
  `seq` alone can lose an event when two events share a `seq`.
- `tail --no-follow` stops after one server page of 5000 events.

Later CLI work (`warren steer`, `warren coordinator start`, `warren runs`)
needs one written contract to follow.

## Intent

Every `warren` command accepts `--json` and then prints NDJSON records in one
versioned shape, with errors as records too and exit codes unchanged.
`warren tail` takes `--after <cursor>` and reports the cursor it reached, so a
coordinator can stop and resume without missing or repeating events, within
the bound Trent accepted (an event committed after 16 or more newer events of
the run were stored may be missed; interview Q24). The
contract is written down in the generated `docs/cli-reference.md`: the rules
in the `--json` global option row and one `--json` line under every command,
both rendered from `src/cli/json-contract.ts`, which later commands extend.

## Chosen shape

### Flag

- New global flag `--json`, accepted before or after the subcommand. It is the
  same as `--output json`. `--json` with `--output ndjson` or
  `--output pretty` is a usage error (exit 2).
- The default `ndjson` mode and `pretty` mode keep their formats. The one
  behavior change outside json mode is `tail`'s reader (see "Tail cursor and
  reader").
- `plan` subcommands' own `--output` accepts `ndjson|json|pretty`; `json`
  there equals `--json`. The effective mode is json when `--json` or any
  `--output json` asks for it, else the subcommand's explicit value, else the
  global mode. `--json` with any explicitly given `--output` other than
  `json`, global or on a `plan` subcommand, exits 2 (a defaulted subcommand
  `--output` does not count).

### Records (`warren.cli/v1`)

Every stdout line in json mode is one compact JSON object:

| `type` | Fields besides `schema`, `type`, `command` | When |
| --- | --- | --- |
| `result` | `data` | the command finished its job (exit code may still be non-zero, e.g. `wait` on a failed run) |
| `error` | `error: {code, message, hint?}`, `exitCode`, optional `cursor` (`tail`) | the command could not finish |
| `event` | `runId`, `cursor`, `data` (the run event wire document, unchanged) | one run event (`tail`, `run`, `plan run`) |
| `progress` | `stage`, `data` | a milestone of a streaming command before its result |

- `schema` is `"warren.cli/v1"`. A breaking change bumps it.
- `command` is the full command path (`show`, `plan status`, `db scrub-events`).
- Rules: one-shot commands print exactly one record. Streaming commands print
  zero or more `event`/`progress` records and then one terminal record. Every
  invocation that exits normally ends with exactly one terminal record
  (`result` or `error`). New fields may be added to any record or `data`
  object within v1; existing fields keep their meaning.
- `error.code` is the error's own code when it has one (server envelope codes,
  `warren_unreachable`, `wait_timeout`, `validation_error`), otherwise
  `usage_error` (exit 2) or `command_failed`. `exitCode` equals the process exit
  code. The human stderr line is still written.
- Commander parse errors (unknown flag, missing argument, bad `--output`) also
  produce an `error` record when `--json` or `--output json` appears in argv.
- `--help` and `--version` are outside the contract (commander text).
- `serve` and `up` boot the server in-process. In json mode the CLI sets
  `WARREN_LOG_LEVEL=silent` for that boot so the server's pino logger (which
  writes to stdout) prints nothing; an explicit non-silent `WARREN_LOG_LEVEL`
  is a usage error in json mode. Stdout then carries only contract records.

### Per-command output

| Command | Records |
| --- | --- |
| `add-project`, `init`, `config migrate`, `login`, `prime`, `show`, `wait`, `cancel`, `plan cancel`, `plan status` | one `result` whose `data` is the document the default mode prints (for `plan cancel`, without its `event` tag); `JSON_CONTRACT` lists each shape |
| `projects` | `result` with `data: {projects: [...]}` |
| `plan list` | `result` with `data: {planRuns: [...]}` |
| `doctor` (both halves) | `result` with `data: {ok, checks: [...]}` (exit 1 when a check fails) |
| `db migrate-to-postgres` | `result` with `data: {ok, tables}` |
| `db scrub-events` | `progress` `start` and `batch` records, then `result` with the `done` document |
| `tail` | `event` records, then `result` `{runId, cursor, events, follow, detached}` |
| `run` | `progress` `spawned` `{runId, agent, project, sandboxId}`, `event` records, then `result` `{runId, state, failureReason, prUrl}`; a run not terminal in time ends with an `error` record (`wait_timeout`, exit 1) |
| `plan run` | `progress` `dispatched` `{planRun, children}`, `event` records, then `result` `{planRunId, state}` (`--no-follow`: `result` `{planRun, children}`) |
| `serve` | `progress` `listening` `{url}`, then `result` `{url}` on shutdown |
| `up` | `progress` `runtime`, `listening`, `logged-in`, `ui`, then `result` `{url}`; the docker-guidance path is a `result` `{guidance}` |

### Tail cursor and reader

Facts (interview, "Revisions after design review 3"): the server's follow
stream dedupes by `seq` alone and so drops one of two events sharing a `seq`;
steer stamps (`max(seq)+1`) routinely collide with the agent's next sandbox
event; a non-follow `?since=&limit=` read returns every stored row; a row can
be committed one database round trip after its `seq` was chosen.

- **Reader.** `tail` does not use the follow stream, in any mode. It polls
  `GET /runs/:id/events?since=&limit=` through the SDK (new optional `limit`
  on `streamRunEvents`; the server already serves it): drain pages until a
  short page; while the run is not terminal, wait about one second and poll
  again; stop after a drain that began once `GET /runs/:id` reported a
  terminal state. `--no-follow` does one drain. Every mode
  keeps its per-event format (default: the raw event line; pretty: the
  rendered line); default and pretty `tail` now also print the events the
  follow stream dropped, with up to about a second of latency. `warren run`
  and `plan run` keep the follow stream; they are not resumable readers, and
  their event-record cursors are positions for `tail --after`.
- **Cursor.** An opaque string. It encodes the highest emitted `seq`, the ids
  of every emitted event with a `seq` from `seq - 16` through `seq` (17 seq
  values, `L = 16` below the newest; each id with its offset below that `seq`),
  and, after a bare `--after <n>`, the floor `n` while it is still inside the
  window. A typical cursor is `"<seq>:<id>"`. Every
  `event` record carries the cursor after it.
- **Resume rule.** Let `lower` be `max(floor, seq - 17)`. Each poll, each next
  page and each `--after` resume asks for events after `lower` (so from
  `seq - 16`, exactly the range whose ids the cursor holds) and drops events
  at or below `lower` and events whose id the cursor holds. Events
  sharing a `seq`, in any order, and rows committed late within the window are
  emitted exactly once. Bound: a row committed after 16 or more newer seqs
  were already stored is missed; the contract states this bound. Trent
  accepted this bound at the PR #24 park, and the mandate's goal now states
  it (interview Q24).
- **Flags.** `--after <cursor>` works in every mode (also a bare `<seq>`,
  meaning "after this seq", the same as `--from-seq`, which stays).
  `--after` with `--from-seq`, or a malformed cursor, is a usage error.
  Cursors from `run` and `plan run` event records are valid `--after` values
  (a `plan run` cursor belongs to that child run).
- **Terminal record.** `cursor` is the last emitted cursor, else the `--after`
  value, else `null`. A SIGINT detach ends with a `result` (`detached: true`,
  exit 130); a read failure ends with an `error` record carrying `cursor`. A
  full page that yields no new event (more than a page of rows inside the
  window) ends with an `error` record instead of looping.
- **Server defect, reported.** The follow stream's `seq`-only dedupe still
  affects `warren run`, `plan run` and the UI. It is pre-existing and
  server-side; it is filed as a follow-up issue and named in the PR. Once
  fixed, `tail` can return to the follow stream without changing the cursor
  contract.

### Code layout

- `src/cli/json-contract.ts` (new): `CLI_JSON_SCHEMA`, record types and
  builders, the error-code rule, and `JSON_CONTRACT` (the per-command table
  above as data).
- `src/cli/tail-cursor.ts` (new): cursor format, parse and resume filter.
- `src/cli/output.ts`: `writeResult` and `commandFailure` write records in
  json mode; new `emitProgress`/`emitEvent` and `usageFailure` helpers;
  `CliContext` gains the resolved command path.
- `src/cli/output-mode.ts` (new): the global `--output`/`--json` wiring moved
  out of `main.ts`, plus the argv scan for commander parse errors.
- Command modules: the json branches listed above.
- `src/client/types.ts` / `client.ts`: `StreamRunEventsOptions.limit`.
- `src/cli/reference.ts`: the walk the reference generator and `warren prime`
  render. `collectGlobalOptions` gives the `--json` row the contract rules;
  `collectCommandReference` appends a "`--json`:" paragraph per command from
  `JSON_CONTRACT`. `--help` text is unchanged by this (it reads commander, not
  the walk).
- `docs/cli-reference.md`: regenerated with the unchanged generator; it now
  holds the contract (rules row, per-command lines, the cursor under `tail`,
  the existing exit-code table).
- `docs/cli-json-output.md` (new): a guide with example sessions, the cursor
  algorithm and the steps for adding a command to the contract; it points at
  the reference for the per-command lines instead of repeating them.
- `warren prime` gains `jsonContract` (rules and per-command entries) and a
  `coordinate` workflow; its golden is regenerated.
- A test in `src/cli` fails when a program command lacks a `JSON_CONTRACT`
  entry or an entry names no command.

## Alternatives considered

- **A separate json mode beside `--output json`.** Rejected: two json modes to
  explain forever, for a mode few scripts use.
- **Raw documents without an envelope.** Rejected: error and result documents
  would be told apart by key sniffing, and there is no version to evolve.
- **Indented single documents for one-shot commands.** Rejected: one line per
  record lets one reader handle every command.
- **A bare `seq` cursor.** Rejected: loses an event when two share a `seq`.
- **A cursor over the server follow stream.** Rejected in design review 3: the
  stream itself drops events that share a `seq`.
- **Stopping for a server fix.** Not needed: non-follow reads return every
  row, so the CLI meets the guarantee alone (interview Q19).
- **An `id` cursor.** Rejected: the server filters by `seq`, not `id`.
- **Moving the server logger off stdout for `serve --json`.** Rejected: a server
  change, outside the mandate.
- **Letting server log lines share stdout with records.** Rejected in design
  review 1: the stream would not be pure contract records.
- **A new section in the generated reference.** Needs a change to
  `scripts/generate-cli-reference.ts`, outside the mandate's listed paths
  (interview Q14).
- **Only linking a separate contract doc from the reference.** Rejected in
  design review 2: the mandate wants the contract in the reference itself
  (interview Q17).

## Constraints

- CLI, SDK and docs only; no server or schema change (mandate constraint 0).
- AGENTS.md rules: Biome, strict TypeScript, 500-line file budget,
  cognitive-complexity ceiling 15, kebab-case files, generated docs kept in
  sync, `check:all` green.
- Minimal edits to `src/cli/main.ts` and `src/cli/register-run-commands.ts`;
  no `runs` command (parallel branch `tb-coordinator-identity`).
- Exit codes unchanged.

## Open risks

- `--output json` consumers see a new shape (envelope, single line). The PR
  description's release note states it; `CHANGELOG.md` is outside the
  mandate's paths and is left to the release (interview Q20).
- `tail` polls about once a second in every mode: up to a second of latency,
  and each poll re-reads the rows in the 16-seq window.
- A row committed after 16 newer seqs were stored would be missed (bound
  stated in the contract).
- The follow stream's `seq`-only dedupe remains for other consumers (filed).
- `serve --json`/`up --json` run with server logging off.
- The rules row in the reference is long for a table cell.
- The guide doc is hand-written; its examples are checked by review, not tests.
- `prime` golden and generated docs change; reviewers must read the diff.

## Changes

- 2026-12-07, after design review 5 (round 5): the cursor wording now says
  the retained ids and the re-read range are the same 17 seq values (review 5
  F1; the reviewed text and the code already used that range). Review 5's
  mandate failure was the 16-seq bound. The run parked behind PR #24 and
  Trent accepted the bound; the goal grant was re-recorded with the bound in
  the mandate's goal (interview Q24). The server defect is filed as a
  follow-up.
