# Interview - tb-cli-json-output

**Feature start:** 2026-12-07
**Status:** concluded 2026-12-07

Working design notes for TrentBrown/warren#22 (part of #21, CLI parity). This run
has goal autonomy: Trent granted it through his manager thread ("start 1 and 2")
and is not watching, so the agent answered every question itself. Each entry
lists the options considered and how reversible the choice is.

Facts gathered before the questions:

- The CLI already has a global `--output ndjson|json|pretty` flag (warren-b61e).
  `ndjson` is the default. `json` prints one indented document for most one-shot
  commands, but several commands ignore it: `projects`, `plan status`,
  `plan list` and both `doctor` halves print NDJSON rows, `plan` commands only
  know `ndjson|pretty`, and `serve`/`up` print plain text.
- Errors only go to stderr as `warren: [code] message` plus an optional hint.
  Usage errors raised inside actions call `process.exit(2)` with a stderr line.
- `GET /runs/:id/events` takes `since=<seq>` (strictly greater) and
  `limit=<n>` (a bounded, non-streaming page). The SDK exposes `sinceSeq` but
  not `limit`. Without `limit`, a non-follow read returns one page of at most
  5000 events, so `warren tail --no-follow` silently stops at 5000 today.
- Each event carries `id` (global row id) and `seq` (per-run). Warren-authored
  events take `max(seq)+1` at write time, so two concurrent writers can store
  the same `seq` for one run (rare; `src/server/handlers/stamp-event.ts` notes
  it). History is ordered by `seq` only.
- `serve` and `up` boot the server in-process, and the server's pino logger
  writes JSON lines to stdout.
- `docs/cli-reference.md` is generated from the commander program by
  `scripts/generate-cli-reference.ts`; `gen:cli-ref:check` fails when stale.

## Q1. How does `--json` relate to the existing `--output` modes?

**Question:** Add a fourth mode, or make `--json` the same as `--output json`?
**Options:** (a) `--json` is a synonym for `--output json`, and json mode moves
to the new contract everywhere; (b) a separate new mode, leaving
`--output json` as today; (c) make the contract the default.
**Answer:** (a). One json mode, not two. The default (`ndjson`) and `pretty`
stay byte-for-byte unchanged, so nobody who passes no flag sees a change.
`--json` together with `--output ndjson|pretty` is a usage error (exit 2).
Changing `--output json` output is a breaking change for its consumers; the
CHANGELOG records it.
**Answered by:** agent
**Reversibility:** medium. Once coordinators script against it, the envelope
is load-bearing; the `schema` version leaves room for a v2.
**Decision:** `--json` == `--output json`; json mode follows the v1 contract.

## Q2. What does a record look like?

**Question:** Raw documents per command, or a shared envelope?
**Options:** (a) raw documents (today's json mode); (b) `{ok, data}` envelope;
(c) typed records with a schema tag.
**Answer:** (c). Every stdout line in json mode is one JSON object with
`schema: "warren.cli/v1"`, `type` (`result`, `error`, `event`, `progress`) and
`command` (the full command path, such as `plan status`). `result` carries
`data`; `error` carries `error: {code, message, hint?}` and `exitCode`;
`event` carries `runId`, `cursor` and `data` (the run event, unchanged);
`progress` carries `stage` and `data`. A `result` can still come with a
non-zero exit code (for example `wait` on a failed run): `type` says whether
the command did its job, the exit code says how it ended.
**Answered by:** agent
**Reversibility:** medium (published contract).
**Decision:** typed records, `schema: "warren.cli/v1"`.

## Q3. One document or one line?

**Question:** Indented single document for one-shot commands, or compact lines?
**Options:** (a) indented document for one-shot, NDJSON for streams;
(b) compact single-line records everywhere.
**Answer:** (b). Every json-mode invocation prints NDJSON; a one-shot command
prints exactly one record. One reader handles every command, and `jq` still
reads a single line.
**Answered by:** agent
**Reversibility:** high.
**Decision:** compact lines everywhere.

## Q4. How are errors reported?

**Question:** Where does a machine-readable error go, and what about exit codes?
**Options:** (a) stderr only; (b) a JSON error document on stderr; (c) an
`error` record on stdout, keeping the human stderr line.
**Answer:** (c). The record is the last line on stdout, so a consumer reads one
stream. `error.code` is the SDK or server error code when the error has one
(`not_found`, `warren_unreachable`, `wait_timeout`, ...), otherwise a stable
CLI code (`usage_error`, `command_failed`). `exitCode` equals the process exit
code. Exit codes stay as in the warren-b61e table. Commander's own parse
errors (unknown flag, missing argument) also produce an error record when
`--json` or `--output json` is on the command line.
**Answered by:** agent
**Reversibility:** high.
**Decision:** error record on stdout plus the existing stderr line.

## Q5. Which commands stream?

**Question:** Which commands emit more than one record?
**Answer:** `tail`, `run` and `plan run` (run events), `db scrub-events`
(batch progress), and the long-running `serve` and `up`. Every other command
emits exactly one record. Every json-mode invocation that exits normally ends
with exactly one terminal record (`result` or `error`).
**Answered by:** agent
**Reversibility:** high.
**Decision:** as listed; `run --json` now streams instead of printing only a
final document, so a coordinator learns the run id before the run ends.

## Q6. What is the tail cursor?

**Question:** Cursor format and resume rule.
**Options:** (a) the bare `seq`; (b) the event `id`; (c) `<seq>:<id>`.
**Answer:** (c), documented as an opaque string. `seq` alone loses the second
of two events that share a `seq` if the reader stops between them; `id` alone
cannot be passed to the server, which filters on `seq`. To resume from
`s:i`, the CLI asks for events after `s-1` and drops events with `seq < s`,
and events with `seq == s` and `id <= i`. `--after` also accepts a bare `seq`
(the same as `--from-seq`, which stays). `--after` and `--from-seq` together is
a usage error.
**Answered by:** agent
**Reversibility:** high while the cursor stays opaque.
**Decision:** `--after <cursor>`, cursor `<seq>:<id>`.

## Q7. How is the last cursor reported?

**Question:** How does a coordinator learn where to resume?
**Answer:** Each `event` record carries its own `cursor`, so a reader killed
mid-stream resumes from the last line it saw. The terminal record of `tail`
(`result` on a normal end or a SIGINT detach, `error` on a stream failure)
carries `cursor` too: the last cursor emitted, else the `--after` value, else
`null`.
**Answered by:** agent
**Reversibility:** high.
**Decision:** cursor on every event and on the terminal record.

## Q8. Should `tail --no-follow` drain past the server's page limit?

**Question:** Today `--no-follow` stops after one server page (5000 events).
**Options:** (a) leave it, the cursor lets a caller continue; (b) page with
`limit` until a short page.
**Answer:** (b). "Drain the backlog" should mean the whole backlog. The SDK gains
an optional `limit` on `streamRunEvents` (the server already serves it). No
server change.
**Answered by:** agent
**Reversibility:** high.
**Decision:** page with `limit` in `--no-follow` mode.

## Q9. Where is the contract written down?

**Question:** One place that later CLI work copies.
**Answer:** A new module `src/cli/json-contract.ts` holds the record types, the
emit helpers and a per-command table of what each command emits. The generated
`docs/cli-reference.md` renders that table in a "Machine-readable output
(`--json`)" section, and `warren prime` includes it. A test fails when a
command exists in the program without a contract entry, so `steer`,
`coordinator start` and `runs` must add one. Rendering it needs a small change
to `scripts/generate-cli-reference.ts`, which only writes
`docs/cli-reference.md`; the agent counts that as docs tooling inside the
"CLI, client and docs" scope.
**Answered by:** agent
**Reversibility:** high.
**Decision:** contract module plus generated docs section plus coverage test.

## Q10. What do `serve` and `up` emit?

**Question:** They run until stopped and share stdout with the server's logs.
**Answer:** `progress` records (`listening` with the URL; for `up` also
`runtime`, `logged-in` and `ui`), then a `result` record on clean shutdown.
The server's pino log lines also go to stdout; consumers select contract
records by `schema`. Redirecting the logger would be a server change, which the
mandate excludes. `up --json` skips the interactive wizard and the browser,
because prompts would corrupt the record stream; the stored `~/.warren/env`
still loads.
**Answered by:** agent
**Reversibility:** high.
**Decision:** as above, with the log caveat documented.

## Q11. How much of `main.ts` changes?

**Question:** `main.ts` and `register-run-commands.ts` overlap with the parallel
coordinator-identity branch.
**Answer:** Move the output-mode wiring (global flag, validation hook, context
getter) into a new module and call it from `main.ts`. Inside actions, replace
the inline usage-error `stderr.write` + `process.exit(2)` pairs with one
helper call. `register-run-commands.ts` only gains the `--after` flag. No new
command.
**Answered by:** agent
**Reversibility:** high.
**Decision:** minimal, mostly-mechanical edits in the two shared files.

## Q12. Do `--help` and `--version` follow the contract?

**Answer:** No. They are commander built-ins that print text and exit; the
contract section says so. `warren prime --json` is the machine-readable
command reference.
**Answered by:** agent
**Reversibility:** high.
**Decision:** documented exclusion.

## Q13. Does anything need a server or schema change?

**Answer:** No. `since` and `limit` already exist on `GET /runs/:id/events`.
**Answered by:** agent
**Reversibility:** n/a.
**Decision:** CLI, SDK and docs only.

## Revisions after design review 1

The independent design review (Codex, FAIL) raised three findings. The entries
below supersede Q6, Q9 and Q10 where they conflict.

## Q14. Where does the contract live, given the file scope? (supersedes Q9)

**Question:** `docs/cli-reference.md` is generated by
`scripts/generate-cli-reference.ts`, which is outside the mandate's listed
paths (`src/cli`, `src/client`, docs). How does the contract get written down?
**Options:** (a) change the generator anyway and argue it is docs tooling;
(b) keep the generator unchanged: write the contract in a new doc
`docs/cli-json-output.md`, make `docs/cli-reference.md` carry it through what the
generator already renders (the `--json` flag row names the contract and links
the doc; `--after` appears under `tail`), and hold the doc to the code with a
test in `src/cli`; (c) stop and ask.
**Answer:** (b). It meets the literal file scope and still updates
`docs/cli-reference.md`. `src/cli/json-contract.ts` holds the per-command table
as data; a test in `src/cli` fails when a program command has no entry in that
table or no row in `docs/cli-json-output.md`, so the doc cannot fall behind the
command list. Inlining the full section into the generated reference later is a
one-function generator change Trent can authorize; the PR says so.
**Answered by:** agent
**Reversibility:** high.
**Decision:** contract doc `docs/cli-json-output.md`, linked from the generated
reference; generator untouched.

## Q15. How do `serve --json` and `up --json` keep stdout clean? (supersedes Q10)

**Question:** The server's pino logger writes to stdout, and redirecting it is
a server change.
**Options:** (a) let log lines mix in and tell consumers to filter (review:
breaks the contract); (b) refuse `--json` for these two commands; (c) in json
mode the CLI boots the server with `WARREN_LOG_LEVEL=silent`, which the server
already honors, and refuses with a usage error when the operator set
`WARREN_LOG_LEVEL` to anything else.
**Answer:** (c). Stdout then carries only contract records, no server code
changes, and an explicit log level is never silently overridden. Operators who
want server logs run without `--json`. The rest of Q10 stands: `progress`
records, then `result`; `up --json` skips the wizard and the browser.
**Answered by:** agent
**Reversibility:** high.
**Decision:** silent server log in json mode; explicit non-silent level is a
usage error.

## Q16. How does the cursor handle events that share a `seq`? (supersedes Q6)

**Question:** History is ordered by `seq` only, so events sharing a `seq` may
arrive in any `id` order; an `id <=` rule can skip or repeat one.
**Options:** (a) keep `<seq>:<id>` and document the gap; (b) the cursor names
every id already emitted at its `seq`: `<seq>:<id>[.<id>...]`.
**Answer:** (b). The usual cursor is still `<seq>:<id>`; it grows only while
several events share one `seq`. To resume from `s:ids`, the CLI asks for events
after `s-1` and drops events with `seq < s` and events at `seq == s` whose id is
in `ids`. That is exact whatever order the tied events arrive in. The same rule
pages `--no-follow` (next page starts after `s-1`), so a tie at a page boundary
is not lost; a full page that yields no new event stops with an error instead
of looping. The CLI's guarantee is relative to what the server delivers:
the server's own follow stream drops a live event whose `seq` equals one it
already sent (`yieldNewerRows` skips `seq <= last`). That is a pre-existing
server behavior, outside this mandate; it is filed as a follow-up.
**Answered by:** agent
**Reversibility:** high while the cursor stays opaque.
**Decision:** id-set cursor.

## Revisions after design review 2

## Q17. How does the contract get into `docs/cli-reference.md` itself? (supersedes Q14)

**Question:** Review 2 holds that the mandate wants the contract written in the
CLI reference, not only linked from it. The generator script stays out of
scope (Q14).
**Options:** (a) change the generator; (b) keep the link-only reference;
(c) use what the generator already renders. It renders the walk in
`src/cli/reference.ts` (inside `src/cli`): each command's `description` as a
raw Markdown paragraph and each global option's description in the Global
options table. The walk can append the contract there without changing what
`--help` prints.
**Answer:** (c). `collectGlobalOptions` gives the `--json` row the contract
rules (record shape, the four types and their fields, the one-terminal-record
rule, exit codes unchanged, error-code rule). `collectCommandReference`
appends one "`--json`:" paragraph per command from `JSON_CONTRACT` (its
records and `result` data). `tail` carries the cursor and its resume rule.
The generated reference then holds the whole contract, and later commands get
their line by adding a `JSON_CONTRACT` entry; `gen:cli-ref:check` keeps it in
sync. `docs/cli-json-output.md` stays, as a guide with examples and the steps
for adding a command, and does not repeat the per-command table. `warren prime`
reads the same walk, so it carries the same lines.
**Answered by:** agent
**Reversibility:** high.
**Decision:** contract rendered into the generated reference through
`src/cli/reference.ts`; generator unchanged.

## Q18. `--json` with a `plan` subcommand's own `--output`? (refines Q1)

**Question:** Review 2: design said both "usage error" and "json wins" for
`plan status --json --output pretty`.
**Answer:** Usage error, uniformly. `--json` with any explicitly given
`--output` value other than `json`, global or on a `plan` subcommand, exits 2
with an error record. A `plan` subcommand's defaulted `--output` does not
count as given.
**Answered by:** agent
**Reversibility:** high.
**Decision:** one rule: explicit non-json `--output` plus `--json` is exit 2.

## Revisions after design review 3

Facts checked after review 3:

- The server's follow stream (`followRunEvents` in `src/runs/events.ts`)
  dedupes by `seq` alone (`yieldNewerRows` skips `seq <= last`), in its history
  replay and its live phase. A non-follow read (`?limit=N`) returns
  `listByRun` rows as stored, every row with `seq > since`, ties included.
- Collisions are not rare: sandbox events keep the sandbox's own `seq`
  (`src/runs/stream/bridge.ts`), while warren-authored events such as
  `steer.sent` (`src/runs/steer.ts`) take `max(seq)+1` at write time. A steer
  during a live run usually collides with the agent's next event, so the
  follow stream drops one of them.
- A row can also be committed late: a writer reads `max(seq)` and inserts one
  database round trip later, by which time newer rows may already be stored.

## Q19. How does `tail --json` avoid the server's dropped events without a server change? (supersedes Q16 and Q8 where they conflict)

**Question:** Review 3: the follow stream drops events, so "resume without
missing events" cannot rest on it, and the mandate says to stop if a server
change is needed.
**Options:** (a) stop and report back (park); (b) keep the follow stream and
scope the guarantee to delivered events (review 3 rejected this); (c) in json
mode, read with non-follow pages, which return every stored row, and carry a
small lookback window in the cursor so a late-committed row is still found.
**Answer:** (c). No server change is needed for the guarantee, so the stop
condition does not trigger. In json mode `tail` polls
`GET /runs/:id/events?since=&limit=` (the documented bounded read,
warren-17c1): it drains pages until a short page, then, while the run is not
terminal, waits about one second and polls again. It stops after a drain that
began once `GET /runs/:id` reported a terminal state. The cursor is the
highest emitted `seq` plus the ids of every emitted event within the last
`L = 16` seqs: `<seq>:<id>[.<id>...]`. Each poll and each resume asks for
events after `seq - L - 1` and drops events below that window and events whose
id the cursor holds. Ties and late rows within the window are therefore
emitted exactly once, in any arrival order. A row committed after 16 or more
newer seqs were stored would be missed; warren allocates `seq` one round trip
before the insert, so that needs 16 events stored within one round trip, and
the contract documents the bound. Default and pretty modes keep the server
follow stream (output unchanged). `--after` works in every mode. The server's
`seq`-only dedupe still affects `warren run`, `plan run` and the UI; it is
filed as a follow-up and named in the PR so the manager hears of it.
**Answered by:** agent
**Reversibility:** high: once the server dedupes by id, json-mode `tail` can
move back to the follow stream without changing the cursor contract.
**Decision:** polling reader with a 16-seq lookback cursor in json mode.

## Q20. CHANGELOG?

**Question:** Review 3: `CHANGELOG.md` is outside the mandate's listed paths.
**Options:** (a) edit it as recent PRs do; (b) leave it and put the release
note, including the changed `--output json` shape, in the PR description.
**Answer:** (b). AGENTS.md does not require a per-PR CHANGELOG entry
(`version:bump` drafts the release section from git history), and the mandate's
paths do not include it.
**Answered by:** agent
**Reversibility:** high.
**Decision:** no CHANGELOG edit; release note in the PR description.

## Revisions after design review 4

## Q21. Which reader does `tail` use outside json mode? (refines Q19)

**Question:** Review 4: `--after` works in every mode, but default and pretty
modes kept the follow stream, which drops events, so the resume guarantee
would fail there.
**Options:** (a) restrict `--after` and the guarantee to json mode; (b) use
the polling reader in every mode.
**Answer:** (b). `warren tail` uses the polling reader in every mode. Each
mode prints the same per-event format as before (default: the raw event line;
pretty: the rendered line), so formats do not change, but default and pretty
`tail` now also print the events the follow stream used to drop, and follow
with up to about a second of latency. `warren run` and `plan run` keep the
follow stream; they are not resumable readers.
**Answered by:** agent
**Reversibility:** high.
**Decision:** one reader for `tail`, all modes.

## Q22. `plan` subcommands and `--output json`? (refines Q18)

**Question:** Review 4: `plan` subcommands accept only `ndjson|pretty`, which
contradicts "`--json` equals `--output json`".
**Answer:** Their `--output` accepts `ndjson|json|pretty`; `json` there is
the same as `--json`. Checked behavior: commander already hands a `--output`
written after a `plan` subcommand to the global option, so the subcommand's
own value is usually its default; the effective mode is json when either
asks for it, else the subcommand's explicit value, else the global mode.
`--json` with an explicit non-json `--output` anywhere stays exit 2.
**Answered by:** agent
**Reversibility:** high.
**Decision:** `plan --output` accepts `json`; one resolution rule.

## Q23. Exact cursor encoding (refines Q19)

**Question:** What exactly does the opaque cursor hold?
**Answer:** The highest emitted `seq`; each emitted event inside the 16-seq
window as its id plus its offset below that `seq`, so a parsed cursor can
slide its window; and, after a bare `--after <n>`, the floor `n` while it is
still inside the window, so a resume never re-reads events at or below `n`.
The resume bound is `lower = max(floor, seq - 17)`: request events after
`lower`, drop events at or below it and events whose id the cursor holds.
`tail`'s `result` data is `{runId, cursor, events, follow, detached}`; a
`run` that is not terminal in time ends with an `error` record
(`wait_timeout`, exit 1) rather than a `result`.
**Answered by:** agent
**Reversibility:** high while the cursor stays opaque.
**Decision:** as above.

## Q24. Proceed with a bounded resume guarantee, or stop? (after design review 5)

**Question:** Review 5's mandate assessment fails the documented bound: a
row committed after 16 or more newer seqs were stored would be missed.
**Facts:** the server chooses `seq` by reading `max(seq)` and inserting
later, outside a transaction (`maxSeqForRun` then `append`), and
`GET /runs/:id/events` filters only by `seq`. A late row can therefore land
below any finite window, and the only unbounded CLI alternative (re-read the
whole log every poll and resume with every emitted id) cannot fit in a
cursor. The mandate's first constraint says a needed server change means
stop and report back. The next planning review would be round 6, where
GateReeve hands back.
**Options:** (a) settle the review with autonomous judgment and ship the
bound (would treat a claimed mandate violation as accepted, which the
protocol forbids); (b) stop, park behind a draft PR, and report the choice
to Trent: accept the bounded guarantee (recommended; the bound needs 16
events stored inside one database round trip), or authorize a small server
change (an id-based `after` filter on `GET /runs/:id/events`, or allocating
`seq` atomically and deduping the follow stream by id).
**Answer:** (b). The run parked behind draft PR #24 and asked Trent. Trent
answered "Accept the bound (Recommended)": amend the guarantee to the
documented 16-event bound, finish the CLI-only work, and file the server
`seq`/dedupe defect as a separate issue.
**Answered by:** human (Trent, at the park)
**Reversibility:** high; nothing merges, and the design, spec draft and
work in progress stay on the branch.
**Decision:** the bound is accepted and stated in the mandate's goal; the
server defect is follow-up work.

## Q25. Continue past the round-6 hand-back? (after design review 6)

**Question:** Design review 6 accepted the bounded CLI-only design under the
amended goal and failed only on the mandate's rule to hand back at review
round 6.
**Answer:** The run handed back: it parked again behind PR #24 and asked
Trent. Trent answered "Continue rounds (Recommended)": record a review-rounds
continue for the design scope, re-review, approve the design, then spec,
implementation and paired reviews, stopping at a ready, unmerged PR. Recorded
as `run.continue` and `human.decide review-rounds continue` for
`planning:design`.
**Answered by:** human (Trent, at the second park)
**Reversibility:** high.
**Decision:** continue; later design rounds keep the round 4-5 band.
