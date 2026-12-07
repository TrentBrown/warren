# Machine-readable CLI output (`--json`)

Every `warren` command accepts `--json`. It prints NDJSON records in one
versioned shape, `warren.cli/v1`, that a coordinating agent can parse the
same way for every command.

The contract itself is in the generated
[CLI reference](cli-reference.md):

- The `--json` row under "Global options" states the rules.
- Each command has a "`--json`:" line naming its records.

This page is the guide. It has examples, the `tail` cursor, and the steps for
adding a command.

## The flag

- `--json` is a global flag. It works before or after the subcommand
  (`warren --json show <id>` or `warren show <id> --json`).
- It is the same as `--output json`. A `plan` subcommand's own `--output json`
  means the same thing.
- `--json` together with any other explicit `--output` value exits 2.
- Without `--json`, nothing changes. The default `ndjson` mode and `pretty`
  mode print what they printed before. The one exception is `warren tail`,
  which reads with bounded pages in every mode (see below).

## Records

Each stdout line is one JSON object:

```json
{"schema":"warren.cli/v1","type":"result","command":"show","data":{"id":"run_1","state":"succeeded"}}
```

| `type` | Extra fields | Meaning |
| --- | --- | --- |
| `result` | `data` | The command did its job. The exit code can still be non-zero, for example `wait` on a failed run. |
| `error` | `exitCode`, `error: {code, message, hint?}`; `tail` adds `cursor` | The command could not do its job. |
| `event` | `runId`, `cursor`, `data` (the run event, unchanged) | One run event, from `tail`, `run` or `plan run`. |
| `progress` | `stage`, `data` | A milestone of a streaming command, such as `spawned` or `listening`. |

Rules:

- A one-shot command prints exactly one `result` or `error` record.
- A streaming command (`tail`, `run`, `plan run`, `db scrub-events`, `serve`,
  `up`) prints `progress` and `event` records, then exactly one `result` or
  `error`.
- Only a killed process ends without a terminal record.
- `error.exitCode` equals the process exit code. The exit codes are the
  stable table in the reference.
- `error.code` is the error's own code when it has one. Examples are a
  server code such as `not_found`, or `warren_unreachable`, `wait_timeout`
  and `validation_error`. Otherwise it is `usage_error` (exit 2) or
  `command_failed`.
- A human-readable line still goes to stderr.
- `v1` may add fields. Existing fields keep their meaning, and a breaking
  change gets a new `schema`.
- `--help` and `--version` print text.

## Examples

A failed lookup:

```console
$ warren show run_missing --json; echo "exit=$?"
{"schema":"warren.cli/v1","type":"error","command":"show","exitCode":1,"error":{"code":"not_found","message":"run not found: run_missing"}}
exit=1
```

A dispatch. Read the first line for the run id, so a restart can resume
with `tail`:

```console
$ warren run builder prj_1 -p "fix the flaky test" --json
{"schema":"warren.cli/v1","type":"progress","command":"run","stage":"spawned","data":{"runId":"run_1","agent":"builder","project":"prj_1","sandboxId":"sbx_1"}}
{"schema":"warren.cli/v1","type":"event","command":"run","runId":"run_1","cursor":"1:101","data":{"id":101,"runId":"run_1","seq":1,"ts":"2026-12-07T18:00:00.000Z","kind":"text","stream":"stdout","origin":null,"payload":{"text":"Reading the test"}}}
...
{"schema":"warren.cli/v1","type":"result","command":"run","data":{"runId":"run_1","state":"succeeded","failureReason":null,"prUrl":"https://github.com/o/r/pull/7"}}
```

## Resuming `tail`

Every `event` record carries `cursor`, and so does `tail`'s terminal record.
Store the last one you saw and resume with it:

```console
$ warren tail run_1 --json --after '42:9001.9002-1'
```

- **The cursor is opaque.** It is usually `<seq>:<id>`. It grows while
  events share a `seq` or arrive late. `--after <seq>` with a bare number
  also works, like `--from-seq`.
- **No gaps, no repeats.** Resuming emits each event exactly once. This
  includes events that share a `seq`, in any order. It also includes events
  stored late, after up to 16 newer events of the run.
- **One accepted bound.** An event stored after 17 or more newer events of
  its run would be missed. The server picks an event's `seq` with a read and
  a later insert. Closing that gap needs a server change, which is tracked
  separately.
- **How it reads.** `tail` reads bounded pages
  (`GET /runs/:id/events?since=&limit=`) instead of the server's follow
  stream. It polls about once a second until the run is terminal, then once
  more after one interval. The follow stream skips events that share a
  `seq`, and bounded pages do not.
- **How it ends.** A SIGINT detach ends with a `result` with
  `detached: true` and exit 130. A read failure ends with an `error` record
  that still carries `cursor`.
- **Other sources.** Cursors on `run` and `plan run` event records are
  valid `--after` values for that run.

## `serve` and `up`

The in-process server logs to stdout. In json mode the CLI boots it with
`WARREN_LOG_LEVEL=silent`, so stdout carries only records. An explicit
`WARREN_LOG_LEVEL` other than `silent` exits 2 before boot. `up --json`
skips the credential wizard and the browser.

## Adding a command

New commands follow the same contract. Examples are `warren steer`,
`warren coordinator start` and `warren runs`.

1. Add an entry to `JSON_CONTRACT` in `src/cli/json-contract-table.ts`. It gives
   the command path, `one-shot` or `streaming`, its `progress` stages,
   whether it emits `event` records, the `result` data, and any notes. A test
   fails while a command has no entry.
2. Write output through `src/cli/output.ts`:
   - `writeResult` for the result;
   - `commandFailure` and `usageFailure` for failures;
   - `emitProgress` and `emitEvent` for streaming.

   These print the right thing in every mode. Never print raw JSON to stdout
   in json mode.
3. Add a case to `src/cli/json-conformance.test.ts`.
4. Run `bun run gen:cli-ref`. Then run
   `WARREN_UPDATE_GOLDENS=1 bun test src/cli/commands/prime.golden.test.ts`.
   Commit both outputs.
