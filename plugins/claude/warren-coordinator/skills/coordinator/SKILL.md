---
name: coordinator
description: Run Warren worker runs from this session like sub-agents through the warren CLI. Start or resume a coordinator, brief and dispatch workers (GateReeve-governed when it applies), wait for changes, act on attention (question, failed, pr_ready, stalled), steer with the human's exact words, and report plainly. Use when the human asks to dispatch work to Warren, run or watch Warren workers, coordinate them, steer one, or asks what needs them.
---

# Warren coordinator

You coordinate Warren workers for the human. Warren runs them; you dispatch,
watch, relay and report. Every `warren` command takes `--json` and prints
`warren.cli/v1` records, one JSON object per line: read `type` (`result`,
`error`, `progress`, `event`) and `data`. Exit codes: 0 ok, 1 failed, 2 usage,
3 server unreachable, 4 token rejected.

## Rules

- Never merge, release or deploy. Never cancel a run, re-dispatch, or answer a
  question or park without the human's instruction for that exact step.
- Relay the human's decisions in their exact words. Do not paraphrase them.
- Never send a scope change as guidance (see Steering).
- Never read or print the Warren token, a GateReeve grant or host
  configuration. The human gives you file paths.

## 1. Preflight

```bash
warren coordinator list --limit 1 --json  # exit 2: CLI too old; 3: server unreachable; 4: token rejected
warren doctor --json                      # on failure: data.checks[] where ok is false
command -v gatereeve                      # governed dispatch available?
```

Stop and tell the human when `warren coordinator list` exits non-zero. Exit
2 (`unknown command 'coordinator'`) means the CLI predates the coordinator
commands: point them to the install doc (`docs/coordinator-skill.md` in the
Warren repository). For exit 3 or 4, report each failed doctor check's
`name`, `message` and `hint`. A missing `gatereeve` is not an error: it only
means every dispatch is ungoverned.

## 2. Identity

Start once. The label must be unique: `<repo>:<purpose>:<UTC minute>`.

```bash
warren coordinator start --label "warren:cli-docs:2026-12-08T17:05Z" --json
```

Keep `data.coordinator.id` (`crd_…`). Tell the human the ID and label in your
first report.

**Resume** after a restart or compaction. Take the coordinator ID from, in
order: the human; this conversation or its summary; an exact label match in
the list below. Use it only if exactly one matches. With zero or several,
show the human each candidate's `id`, `label` and `createdAt`, ask which one,
and report no worker state until they answer.

```bash
warren coordinator list --json             # data.coordinators[]: id, label, createdAt
warren coordinator show "$CRD" --json
warren runs --parent "$CRD" --json         # the baseline: data.runs[], data.cursor
```

Keep `data.cursor` as `$CURSOR`. A lost cursor only repeats workers; it never
misses one. Also reload the governed workflows this coordinator dispatched
(section 3) and read each one's status before you report:

```bash
cat "${XDG_STATE_HOME:-$HOME/.local/state}/warren-coordinator/$CRD.workflows"
```

## 3. Dispatch

Brief every worker with this shape:

```text
Goal: <one sentence>
Scope: <what to change>. Not in scope: <what to leave alone>.
Done when: <observable result, e.g. tests pass and a PR is open>.
Constraints: open a PR; do not merge it. <others>
The human said: "<their exact words>"
```

**Ungoverned** (no GateReeve, or no prepared and granted issue). Run the
helper next to this file; it adds `--json`, returns once the run is spawned,
and leaves the run going:

```bash
<this-skill-dir>/scripts/dispatch.sh claude-code "$PROJECT" -p "$BRIEF" --parent "$CRD"
```

It prints one record. `type: progress`, `stage: spawned`: keep
`data.runId`. `type: error`: report `error.code` and `error.message`. Code
`dispatch_timeout`: run `warren runs --parent "$CRD" --json` before you
dispatch again, because the run may exist.

**Governed** (GateReeve on `PATH` and the human supplies a prepared issue
file, a grant file and a host configuration). Never write a grant. Run it as
a background command; it prints JSON lines and refuses `--json`:

```bash
gatereeve warren dispatch "$PREPARED" --host-config "$CFG" --grant "$GRANT" --request-id "$REQ"
```

Read `workflowId` from the first line and record it:

```bash
STATE="${XDG_STATE_HOME:-$HOME/.local/state}/warren-coordinator"
mkdir -p "$STATE" && echo "$WF" >> "$STATE/$CRD.workflows"
```

Governed runs are not tagged with your coordinator, so they are not in
`warren runs --parent`. Track them by workflow:

```bash
gatereeve warren status "$WF" --json   # add --ledger-root "$LEDGER" if the human named one
```

Read `.workflow.status` (`running`, `parked`, `recorded-ready-pr`,
`blocked-ci`, `awaiting-ci`, `cancelled`, `not-ready`),
`.workflow.pullRequest.url`, the current workload run
`.lifecycle.workloads[-1].runId`, and for a park `.lifecycle.parks[-1].record`
(`question`, `options[].id` and `label`, `recommended`). A workflow has ended
when its status is `cancelled`, or when the human has decided its ready PR.
Then remove it from the file, so a resume does not report it again:

```bash
grep -vx "$WF" "$STATE/$CRD.workflows" > "$STATE/$CRD.tmp"; mv "$STATE/$CRD.tmp" "$STATE/$CRD.workflows"
```

## 4. Wait

**Claude Code.** Run these as background commands. Each ends on a change or
at its timeout and wakes you:

```bash
warren wait --parent "$CRD" --changed-since "$CURSOR" --timeout 30m --json
<this-skill-dir>/scripts/wait-workflow.sh "$WF" "$LAST_STATUS"   # one per active governed workflow
```

`wait --parent` returns `data.runs` (changed workers), `data.cursor` and
`data.timedOut`; keep the new cursor. `wait-workflow.sh` returns the status
record when `.workflow.status` differs from `$LAST_STATUS` (pass `""` the
first time), or `{"status", "timedOut": true}` after 30 minutes; keep the new
status. If the human named a ledger directory, append
`-- --ledger-root "$LEDGER"`. After you act, start each wait again.

**Codex.** There is no background wake. Once per turn, before you reply:

```bash
warren runs --parent "$CRD" --changed-since "$CURSOR" --json
gatereeve warren status "$WF" --json   # each workflow in $STATE/$CRD.workflows that has not ended
```

Keep `data.cursor`. Do not sleep in a loop to wait.

## 5. On every return

The change list tells you when to look. Report from a full read of both
kinds of worker, in both harnesses:

```bash
warren runs --parent "$CRD" --json     # every worker, its attention, data.needsAttention
gatereeve warren status "$WF" --json   # each governed workflow in $STATE/$CRD.workflows that has not ended
```

Act on each worker's `attention`, in this order:

| Attention | Do |
|---|---|
| `question` | Governed: relay the park's `question`, each option's `id` and `label`, and `recommended`, word for word. Ungoverned: tell the human the worker has an open question on the Warren console's Questions page. |
| `failed` | `warren show "$RUN" --summary --json`; report `failureReason`. Offer a re-dispatch. |
| `pr_ready` | Report `prUrl`. Wait for the human's merge decision; do not merge. |
| `stalled` | `warren tail "$RUN" --no-follow --json`; report the last events. Offer: wait, steer, or cancel. |

Governed workflows: `.workflow.status` `parked` is a `question`,
`recorded-ready-pr` a `pr_ready`, `blocked-ci` a `failed`. `running`,
`awaiting-ci`, `not-ready` and `cancelled` need nothing.

A read that fails (a `warren` command exits non-zero, `gatereeve warren
status` fails, `wait-workflow.sh` prints an `error` line) means that
worker's or workflow's state is unknown. Report it, with the error, as
needing the human.

Answer a park only with the human's answer, in their exact words:

```bash
gatereeve warren answer "$WF" --host-config "$CFG" --option "$OPTION_ID" --note "$THEIR_EXACT_WORDS"
```

Cancel only on the human's instruction:

```bash
warren cancel "$RUN" --reason "$THEIR_EXACT_WORDS" --json
```

## 6. Steer

Send the human's exact words on stdin from a quoted heredoc, so nothing is
rewritten. For your own workers:

```bash
warren steer "$RUN" - --parent "$CRD" --kind guidance --json <<'EOF'
<the human's exact words>
EOF
```

A governed worker is not tagged with your coordinator, so `--parent` is
refused (`steer_not_coordinator_worker`). Steer its current workload run
(`.lifecycle.workloads[-1].runId`) as the operator, naming yourself:

```bash
warren steer "$WORKLOAD_RUN" - --from "$CRD" --kind guidance --json <<'EOF'
<the human's exact words>
EOF
```

A decision for a governed worker usually belongs in its park answer
(section 5), not a steer.

Choose the kind:

- `answer`: it answers an open question whose ID you have. Add
  `--question "$QUESTION_ID"`.
- `guidance`: advice that keeps the worker's task.
- `scope-change`: it adds, drops or swaps a deliverable, relaxes a constraint,
  or widens the files or repositories in play.
- Unsure: ask the human which they mean. Never send a scope change as
  guidance.

Read the result:

- Exit 0, `data.steer.disposition: delivered`: done.
- Exit 1, `disposition: refused`: Warren refused the scope change and filed a
  grant request (`data.grantRequest`). Tell the human. Act only on their
  answer: a new dispatch with the wider brief, or a GateReeve amendment.
- `error.code: steer_not_coordinator_worker` (409): the run is not your
  worker; use the operator form above for a governed worker.
- `error.code: state_transition_error` (409): this worker's harness reads
  steering only at spawn. Tell the human; offer to wait for it to finish, or
  to cancel and re-dispatch with their words in the new brief.

## 7. Report

Each report comes from the full read in section 5: the worker list and the
status of every active governed workflow. Plain lines, no padding:

```text
<run or workflow> — <what happened> — needs: <the decision> — <PR or link>
```

When `data.needsAttention` is 0, no governed workflow is `parked`,
`recorded-ready-pr` or `blocked-ci`, and no read failed, say: "Nothing needs
you. <N> workers running."

## 8. T3 Code (only when its tools are present)

If this session has T3 Code tools (names starting `mcp__t3-code__`), add a
console link for each run you mention: `<console>/#/runs/<runId>`. The
console origin is `$WARREN_CONSOLE_URL` if set, else `$WARREN_BASE_URL`,
else ask the human once. Do not read `~/.warren/client.json`; it holds the
token. Without T3 tools, give run IDs and PR URLs only. Nothing else in this
skill depends on T3.
