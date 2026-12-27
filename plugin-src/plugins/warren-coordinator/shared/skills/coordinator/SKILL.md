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
`name`, `message` and `hint`. The recovery helper requires Node.js 20 or later.
If GateReeve is unavailable, report governed work as unknown. Never fall
back to ordinary dispatch for a governed request.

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
<this-skill-dir>/scripts/recover.mjs "$CRD"
```

Use the same Warren instance and authorized GateReeve ledger. Add
`--ledger-root "$LEDGER"` to every recovery when the operator specifies it.
Repeat `--legacy "$WF"` for each untagged workflow explicitly identified by
the operator. Retain those arguments on every refresh. Neither a project
nor the old `.workflows` file proves ownership. If legacy IDs are unknown,
ask for them. An untagged workflow cannot be discovered by parent ID alone.

The helper reads a full parent list, then operator details for each run,
then one GateReeve status per distinct governed workflow. It checks the
admission and workload history against Warren. Keep its `cursor` as
`$CURSOR`. A lost cursor only repeats workers. Use section 5 to interpret
the report. Recovery is read-only.

## 3. Dispatch

Brief every worker with this shape:

```text
Goal: <one sentence>
Scope: <what to change>. Not in scope: <what to leave alone>.
Done when: <observable result, e.g. tests pass and a PR is open>.
Constraints: open a PR; do not merge it. <others>
The human said: "<their exact words>"
```

**Ungoverned** (the human requested ordinary work). Run the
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

The operator can name your exact `coordinatorId` in the grant before
dispatch. GateReeve sends the workflow ID and, when admitted, that
coordinator ID to Warren. Never read, write or retag a grant. Retain
the returned `workflowId` and request ID. If a result is ambiguous, refresh
and reconcile with the operator before considering another dispatch.
A missing row does not prove the request failed. If a known tagged workflow
is absent from the report, flag that ID as unresolved. For a known untagged
dispatch confirm the ID with the operator and use explicit legacy recovery.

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
status. Treat the raw result as private. Do not relay it. If the human named a ledger directory, append
`-- --ledger-root "$LEDGER"`. After you act, start each wait again.

**Codex.** There is no background wake. Once per turn, before you reply:

```bash
warren runs --parent "$CRD" --changed-since "$CURSOR" --json
```

Keep `data.cursor`. Do not sleep in a loop to wait.

## 5. On every return

Wake signals only tell you when to look. Before reporting in either
harness, repeat the full recovery from section 2 including ledger and
legacy arguments. Keep its cursor. On exit 1 read the partial report and
flag every `unresolved` entry by ID and reason. On exit 2 or no usable
report, stop and report the failed read. A failure or missing checkpoint
means unknown, never done. Do not act on incomplete evidence.

GateReeve can omit `lifecycle.parks` before the first park. A partial read
can look the same. Report the verified workflow ID, run ID, status and
any validated PR link from `unresolved`. Flag missing history and open
escalations for manual attention even when a second error appears.
Keep verified details visible for answered or closed parks awaiting
reconciliation. Do not offer choices on unresolved rows. Keep
`legacy: true` entries separate. An explicit empty list
rules out a recorded park only if the workflow status also agrees. Never
infer that a later park cleared an earlier escalation without a recorded
closure.

Use `ordinary` for Warren attention. Report each entry in `workflows`
once, using its `workflowId`, latest `runId`, GateReeve `status` and
`prUrl`. Identify `legacy` separately as explicitly supplied, unowned
work. Do not report superseded runs, their attention or duplicate inbox
questions. GateReeve owns governed status and decisions.

For ordinary workers, handle `attention` in this order. Map governed status as below.

| Attention | Do |
|---|---|
| `question` | Governed: give the decision's `parkId` and `replacements`, relay `question`, each option's `id` and `label`, and `recommended` option and reason word for word. Ordinary: tell the human the worker has an open question on the Warren console's Questions page. |
| `failed` | `warren show "$RUN" --summary --json`; report `failureReason`. Offer a re-dispatch. |
| `pr_ready` | Report `prUrl`. Wait for the human's merge decision; do not merge. |
| `stalled` | `warren tail "$RUN" --no-follow --json`; report the last events. Offer: wait, steer, or cancel. |

For governed and legacy rows map `status` `parked` to `question` and
`recorded-ready-pr` to `pr_ready`. Report `blocked-ci` through GateReeve
without suggesting a new dispatch. `running`,
`awaiting-ci`, `not-ready` and `cancelled` need nothing.

A failed wait also requires a fresh read. Escalated parks require manual
attention. Do not offer an answer for a resolved or uncertain decision.

**Before acting**, even after a successful report, refresh from section 2.
Verify the same coordinator, workflow, latest run and, for a decision,
park ID, replacement count, question and options. Verify legacy work
remains untagged. Confirm the host configuration targets the same ledger
with the operator. If anything changed or conflicts, stop and ask for a
new instruction. A recommendation grants no authority.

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
rewritten. For ordinary workers:

```bash
warren steer "$RUN" - --parent "$CRD" --kind guidance --json <<'EOF'
<the human's exact words>
EOF
```

For a verified governed worker use its latest run and workflow ID:

```bash
warren steer "$WORKLOAD_RUN" - --parent "$CRD" --workflow "$WF" --kind guidance --json <<'EOF'
<the human's exact words>
EOF
```

Only for explicitly confirmed untagged legacy work, use the operator
form with `--from "$CRD"` instead of `--parent "$CRD"`. This display
name confers no membership. Never switch forms to bypass a rejection.

Use the park answer path in section 5 for a governed decision. Never
substitute a steer.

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
- `error.code: steer_not_coordinator_worker` (409): stop and refresh.
  Report the conflict. Treat `steer_workflow_mismatch` the same way.
- `error.code: state_transition_error` (409): this worker's harness reads
  steering only at spawn. Tell the human; offer to wait for it to finish, or
  to cancel and re-dispatch with their words in the new brief.

## 7. Report

Each report comes from the full read in section 5: the worker list and the
status of every active governed workflow. Plain lines, no padding:

```text
<run or workflow> — <what happened> — needs: <the decision> — <PR or link>
```

When ordinary attention and `unresolved` are empty, no governed or legacy workflow is `parked`,
`recorded-ready-pr` or `blocked-ci`, and no read failed, say: "Nothing needs
you. <N> workers running." Count running ordinary workers and running
logical workflows once each. Do not count past workloads.

## 8. T3 Code (only when its tools are present)

If this session has T3 Code tools (names starting `mcp__t3-code__`), add a
console link for each run you mention: `<console>/#/runs/<runId>`. The
console origin is `$WARREN_CONSOLE_URL` if set, else `$WARREN_BASE_URL`,
else ask the human once. Do not read `~/.warren/client.json`; it holds the
token. Without T3 tools, give run IDs and PR URLs only. Nothing else in this
skill depends on T3.
