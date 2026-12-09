# Spec - tb-coordinator-skill

**Feature:** `tb-coordinator-skill`
**Created:** 2026-12-08

## Summary

TrentBrown/warren#32: a plugin, `warren-coordinator`, shipped from this
repository for Claude Code and Codex. Its one skill, `coordinator`, teaches a
coordinating session to run Warren workers through the `warren` CLI on `main`
(`d1f90b84`): identity and resume, dispatch (GateReeve-governed when it
applies), waiting per harness with an attention check on every return,
steering with the human's exact words and the right kind, the no-merge,
no-release, no-deploy rule, plain reporting, and T3 Code links only when T3's
tools are present. It ships with an install and use doc, a static check that
keeps the skill's commands true to the CLI, a dispatch helper with a test,
and a smoke test that the plugin loads and its skill is discoverable in both
harnesses. The approved design is `design.md` (decisions D1 to D13, D1a,
D5a, D6a, D6b, D6c and D7a in `interview.md`).

## Definition of Done

The global Definition of Done in the software development workflow applies.
It is `resources/protocol/DEFINITION-OF-DONE.md` in the workflow plugin, and
boundary reviewers receive it with the review packet. Project-specific items:

- `bun run check:all --bail` passes 12/12 on the candidate (AGENTS.md
  quality gates).
- No file under `src/` changes: no server, SDK, CLI or UI behaviour changes.
- `AGENTS.md` lists `gen:plugins:check` with the checks that ride in `lint`,
  and `check:agents` passes.
- `bun run smoke:coordinator-plugin --require-both` passes on a machine with
  both harnesses, and its output is quoted in the PR description.

## Failure model

Handled conditions:
- Claude Code 2.1.333 or later and Codex 0.172.0 or later, on macOS or
  Linux, installing the plugin from this repository (a GitHub marketplace
  source or a local checkout path).
- A `warren` CLI built from `main` at or after `d1f90b84`, talking to a
  reachable Warren server with an operator token; or an older CLI, which the
  skill's preflight detects.
- A coordinator with up to 500 workers (Warren's limit), ungoverned workers
  dispatched with `warren run --parent`, and governed workers dispatched with
  `gatereeve warren dispatch` when `gatereeve` is on `PATH`.
- Builtin harnesses that read steering only at spawn (`steering:
  spawn-only`), which refuse a delivered steer to a running worker with 409.
- `dispatch.sh` facing a CLI that prints the `spawned` record, a CLI that
  ends with an `error` record before spawning, a CLI that ends with no
  output, and a CLI that prints nothing for at most
  `WARREN_DISPATCH_TIMEOUT` seconds (default 120).
- `wait-workflow.sh` facing a `gatereeve` whose status changes, one whose
  status stays the same until the timeout, and one that fails.
- The harness smoke run on a machine where either harness, both or neither
  is on `PATH`.

Outside the model, the skill and the scripts detect and refuse with a clear
message, never a silent best effort:
- An old `warren` CLI (no `coordinator` command; `warren coordinator list`
  exits 2 with `unknown command 'coordinator'`): the preflight stops and
  points the human to the install doc.
- An unreachable server or a rejected token (`warren coordinator list` exits
  3 or 4): the skill stops and reports each failed `warren doctor --json`
  check (`name`, `message`, `hint`).
- An ambiguous or unknown coordinator on resume: the skill asks the human and
  reports no worker state.
- A missing harness in `--require-both` mode, a failed install, or a skill
  missing from a harness's listing: the smoke run exits non-zero and names
  the harness and the step.
- A skill or doc `warren` command line that names an unknown command or flag,
  or lacks `--json`: the static check fails and names the file and line.

## Acceptance Criteria

- **AC1. Packaging.** The source follows GateReeve's `plugin-src/` layout:
  `plugin-src/catalogs/{claude,codex}/marketplace.json` and
  `plugin-src/plugins/warren-coordinator/{claude,codex,shared}/`.
  `bun run gen:plugins` writes `.claude-plugin/marketplace.json`,
  `.agents/plugins/marketplace.json`, `plugins/claude/warren-coordinator/`
  and `plugins/codex/warren-coordinator/` (the harness manifest plus the
  shared files), and the output is committed. Both catalogs name marketplace
  `warren` with one plugin `warren-coordinator` whose source is its
  harness's generated directory. The two manifests have the same `name`,
  `version` and `description` and point `skills` at `./skills/`.
  `skills/coordinator/SKILL.md` has front matter `name: coordinator` and a
  description that says when to use it. `bun run gen:plugins:check` exits
  non-zero, naming the file, when the committed output differs from what
  `gen:plugins` writes, and runs inside `bun run lint`.
- **AC2. Loads in both harnesses.** `bun run smoke:coordinator-plugin` adds
  this checkout as a marketplace and installs `warren-coordinator@warren`
  under throwaway homes, and reports for each harness on `PATH`: Claude Code
  `claude plugin details` lists skill `coordinator`; Codex `codex debug
  prompt-input` lists `warren-coordinator:coordinator`. It exits 0 when every
  harness found passes, prints `skipped` for a harness not on `PATH`, and
  with `--require-both` exits non-zero unless both pass. It needs no login
  and makes no model call, and it never changes the user's own harness
  configuration.
- **AC3. Identity and resume.** The skill starts a coordinator with `warren
  coordinator start --label <repo>:<purpose>:<UTC minute> --json` and reports
  its ID and label to the human. To resume it uses, in order, the ID the human
  gives, the ID in the conversation, or an exact label match in `warren
  coordinator list --json`; with zero or several matches it asks the human
  and reports no worker state until they pick. It then rebuilds its baseline
  with `warren coordinator show <id> --json` and `warren runs --parent <id>
  --json`, keeping `data.cursor`.
- **AC4. Dispatch.** The skill gives a brief template (goal, scope and
  non-goals, done-when, constraints including "do not merge", the human's
  words quoted exactly) and dispatches an ungoverned worker with
  `scripts/dispatch.sh <agent> <project> -p <brief> --parent <id>`, reading
  `data.runId`. `dispatch.sh` prints exactly one `warren.cli/v1` record: the
  `spawned` record (exit 0, then it stops the CLI and the run keeps going),
  the CLI's own last record when the CLI ends first (the CLI's exit code, 1
  when it was 0; a `dispatch_no_output` error record when the CLI printed
  nothing), or its own `dispatch_timeout` error record after the timeout
  (exit 1). After a `dispatch_timeout` the skill checks `warren runs
  --parent <id> --json` before dispatching again. When `gatereeve` is on
  `PATH` and the human supplies a prepared issue, a grant file and a host
  configuration, the skill dispatches with `gatereeve warren dispatch` instead,
  records the `workflowId` in
  `${XDG_STATE_HOME:-$HOME/.local/state}/warren-coordinator/<crd_id>.workflows`,
  and never writes a grant itself.
- **AC5. Waiting.** In Claude Code the skill runs `warren wait --parent <id>
  --changed-since <cursor> --timeout 30m --json` as a background command and
  re-arms it after each return, plus one background `scripts/wait-workflow.sh
  <wf> <last-status>` per active governed workflow. `wait-workflow.sh` reads
  `gatereeve warren status <wf> --json` every `WARREN_WORKFLOW_POLL` seconds
  (default 10) and prints the status record, exit 0, as soon as
  `.workflow.status` differs from `<last-status>`; prints
  `{"workflowId","status","timedOut":true}`, exit 0, after the timeout
  (default 1800 s); and ends with `gatereeve`'s exit code and an `error`
  line when `gatereeve` fails or prints no JSON (exit 1 then). In Codex
  it runs `warren runs --parent <id> --changed-since <cursor> --json` and
  `gatereeve warren status <wf> --json` per active workflow once per turn, and
  never sleeps in a loop. Both keep the latest `data.cursor`.
- **AC6. Attention on every return.** For each worker listed on a return the
  skill acts on its `attention`: `question` (governed: relay
  `.lifecycle.parks[-1].record` question, options and recommendation
  verbatim; ungoverned: send the human to the console's Questions page),
  `failed` (report `failureReason` from `warren show <id> --summary --json`),
  `pr_ready` (report the PR URL and wait for the human), `stalled` (read the
  latest events with `warren tail <id> --no-follow --json` and offer wait,
  steer or cancel). It answers a park with `gatereeve warren answer <wf>
  --host-config <cfg> --option <id> --note <the human's exact words>` only on
  the human's answer. When a read fails (a `warren` command exits non-zero,
  `gatereeve warren status` fails, or `wait-workflow.sh` prints an `error`
  line), the skill reports that worker's or workflow's state as unknown,
  with the error, as a line that needs the human.
- **AC7. Steering.** The skill sends `warren steer <run> - --parent <id>
  --kind <kind> --json` with the human's exact words on stdin from a quoted
  heredoc. It states the kind rules: `answer` only with `--question` for a
  known open question; `guidance` only for advice that keeps the task;
  `scope-change` for anything that adds, drops or swaps a deliverable,
  relaxes a constraint, or widens the files or repositories in play; ask the
  human when unsure; never send a scope change as guidance. It handles a
  refused scope change (exit 1, `disposition: "refused"`, grant request) and
  a 409 `state_transition_error` (spawn-only harness: offer to wait, or to
  cancel and re-dispatch on the human's instruction).
- **AC8. Rules, reporting and T3.** The skill states that the coordinator
  never merges, releases or deploys, and never cancels, re-dispatches or
  answers a question, without the human's instruction for that step. Its
  report format lists one line per worker that needs the human and says
  "Nothing needs you" with a count of running workers when that is true.
  Each report comes from a full read (`warren runs --parent <id> --json`
  plus `gatereeve warren status <wf> --json` per active workflow), lists
  every worker whose `attention` is non-empty whether or not it changed, and
  says "Nothing needs you" only when `data.needsAttention` is 0, no governed
  workflow is `parked`, `recorded-ready-pr` or `blocked-ci`, and no read in
  that report failed. Only when T3 Code's tools are present does it
  add a console link `<console>/#/runs/<runId>` per run; nothing else depends
  on T3.
- **AC9. The skill's commands stay true to the CLI.** `bun test` runs a check
  that every `warren` command line inside fenced code in `SKILL.md` and
  `docs/coordinator-skill.md` names a command path of `buildProgram()`, uses
  only flags that command (or the program) defines, and includes `--json`;
  that a `dispatch.sh` line uses only `warren run` flags and no `--json`;
  that a `gatereeve warren status` line has `--json` and a `gatereeve warren
  dispatch` or `answer` line has none (those commands refuse it); that the
  manifests and catalogs agree (AC1); and that both helpers are executable.
  A planted unknown flag, unknown command, missing `--json`, or `--json` on a
  GateReeve dispatch line fails it, naming the file and line.
- **AC10. Install and use doc.** `docs/coordinator-skill.md` covers: the CLI
  it needs and how to install it from `main` until a release ships; install
  in Claude Code and in Codex (GitHub and local-path forms) with a verify
  step; first use and resume; how each harness waits; GateReeve-governed use;
  the rules; and the smoke test. `docs/README.md` and the plugin's
  `README.md` link it. It names no tailnet host and no secret.

- **AC11. Preflight.** Before it starts or resumes a coordinator, the skill
  runs `warren coordinator list --limit 1 --json`. On exit 2 it stops and
  points the human to the install doc (the CLI lacks the coordinator
  commands). On exit 3 or 4 it stops and reports each failed check of
  `warren doctor --json` (`name`, `message`, `hint`). It checks
  `command -v gatereeve` before it offers governed dispatch.

## Rubric

| # | Criterion | Pass | Fail | Evidence |
|---|-----------|------|------|----------|
| R1 | AC1 packaging, generation and agreement | Source and generated trees exist with the stated fields; names, versions, descriptions agree; `gen:plugins:check` passes on the tree, fails naming the file after a planted edit to generated output, and runs in `lint` | A file missing, a field disagreeing, or the check passing a planted edit | Static check and generator test output; `package.json` lint chain |
| R2 | AC2 harness smoke | `--require-both` run exits 0 with both harnesses `pass`; a run with one harness hidden from `PATH` prints `skipped` and exits 0 (non-zero with `--require-both`); user config untouched | Another outcome | Smoke output quoted in PR; smoke unit test |
| R3 | AC3 identity and resume | SKILL.md has the start command, the ID report, the 3-step resume order, the ask-on-0-or-2+ rule, and the baseline commands with `--json` | A part missing, or a guess on ambiguity | SKILL.md section; static check |
| R4 | AC4 dispatch and helper | SKILL.md has the brief template and both dispatch paths with the workflow file; `dispatch.sh` test covers spawned, early error, no output and timeout with the stated record and exit code, and never runs `warren cancel` | A path or helper case missing or wrong | SKILL.md; `dispatch.sh` test output |
| R5 | AC5 waiting per harness | Claude Code background waits (parent and `wait-workflow.sh`) and Codex once-per-turn reads are stated with `--json` and cursor handling; `wait-workflow.sh` test covers change, timeout and failure with the stated output and exit code | Either harness missing, a sleep loop in Codex, no cursor, or a helper case wrong | SKILL.md section; `wait-workflow.sh` test output |
| R6 | AC6 attention handling | All four reasons have an action; governed park fields named; answer only on the human's answer; a failed read is reported as unknown with its error | A reason missing, or an unprompted answer | SKILL.md section |
| R7 | AC7 steering rules | Exact-words stdin form, the three kind rules, ask-when-unsure, never scope change as guidance, refused and 409 handling | A rule missing | SKILL.md section |
| R8 | AC8 rules, reporting, T3 | No merge/release/deploy/cancel/re-dispatch/answer without the human; full read before each report; "Nothing needs you" only on 0 attention, 0 governed workflows needing the human and 0 failed reads; T3 links only when T3 tools exist | One of them missing | SKILL.md section |
| R9 | AC9 drift check | Test passes on the tree and fails on each of the 4 planted defects (unknown flag, unknown command, missing `--json`, `--json` on a GateReeve dispatch line) naming file and line | Passes a planted defect or fails the clean tree | Test output |
| R10 | AC10 doc | Doc has every listed topic, is linked from both places, and has no tailnet host or secret | A topic or link missing, or a host or secret present | Doc; grep |
| R11 | Gates | `bun run check:all --bail` 12/12 on the candidate; no `src/` change | A gate red, or a `src/` change | Gate log; `git diff --stat` |
| R12 | AC11 preflight | SKILL.md runs `warren coordinator list --limit 1 --json` first and states the action for exit 2 (install doc) and exits 3 or 4 (doctor's failed checks), then checks for `gatereeve`; the exit codes match a run of the CLI against a closed port and of the 0.19.3 CLI | A step missing, or an exit code that the CLI does not produce | SKILL.md section 1; recorded CLI runs in scratchpad S5 |

## Changes

Append spec amendments here. Do not remove or weaken original criteria.

- **2026-12-08, amendment 1 (agent, in mandate).** The failure model named
  `warren doctor` exit 3 or 4 and a `usage_error` record as the preflight
  signals. Running the CLI showed otherwise: `warren doctor --json` exits 1
  with failed checks in `data.checks`, `warren coordinator list --json`
  exits 3 (unreachable) or 4 (token rejected), and the released 0.19.3 CLI
  exits 2 with plain-text `unknown command 'coordinator'` and no JSON record.
  The two failure-model lines now name those observed signals. No criterion
  is removed or weakened.
- **2026-12-08, amendment 2 (agent, in mandate).** Spec review round 2
  found the failure model's preflight had no criterion. AC11 and R12 add it.
- **2026-12-08, amendment 3 (agent, in mandate).** Spec review round 3
  found no coordinator action for a failed status read. AC6, AC8, R6 and R8
  now require it to be reported as unknown, and it blocks "Nothing needs
  you".
