# Interview - tb-coordinator-skill

**Feature start:** 2026-12-08
**Status:** concluded

Working design notes for TrentBrown/warren#32 (the coordinator skill), layer 2
of the CLI-parity program TrentBrown/warren#21. This is a goal run: the human
is not watching, so every entry below was answered by the agent from the issue
text, the #21 design ("a portable skill", "Waiting", "Steering as recorded
authority"), the coordinator and steering design records
(`docs/design/coordinators.md`, `docs/design/steering-authority.md`), the CLI
reference on `main` (`d1f90b84`), the GateReeve repository and probes of the
installed `claude` (2.1.333) and `codex` (0.172.0) CLIs. Each entry records the
options considered and how the choice can be undone.

Grounding facts observed before the interview:

- This repository ships no plugin today. It has repository-local skills in
  `.claude/skills/` and `.agents/skills/`, which load only inside this
  checkout.
- GateReeve publishes a marketplace whose root holds
  `.claude-plugin/marketplace.json` (Claude Code) and
  `.agents/plugins/marketplace.json` (Codex). Each plugin has a
  `.claude-plugin/plugin.json` or `.codex-plugin/plugin.json` manifest and a
  `skills/` directory. Its source lives in `plugin-src/` and a build writes a
  separate `marketplace` branch, because its two harness packages differ in
  hooks.
- A probe showed that one plugin directory holding both manifests and one
  `skills/` directory installs in both harnesses from a local marketplace,
  with isolated `CLAUDE_CONFIG_DIR` and `CODEX_HOME`. `claude plugin details`
  lists the skill, and `codex debug prompt-input` shows it in the
  model-visible skill list. Neither needs a model call or a login.
- `warren run --json` follows the run until it is terminal. Its first record
  is `progress` with `stage: "spawned"` and `data.runId`. SIGINT detaches
  (exit 130) and the run keeps going.
- Every builtin agent declares `steering: spawn-only`. An `answer` or
  `guidance` steer to a run that has left `queued` is refused with 409
  `state_transition_error`. A `scope-change` steer is refused by design and
  files a grant request.
- The CLI has no command that reads the questions inbox. The worker summary
  in `warren runs --parent` names `question` attention but not the question
  ID or text.
- `gatereeve warren dispatch` takes a prepared feature, a private host
  configuration and a private human grant. It passes no coordinator ID and no
  `workflowId` to Warren (TrentBrown/gatereeve#267 tracks the workflow ID).
  `gatereeve warren status <wf> --json` shows the workflow and its park, and
  `gatereeve warren answer <wf> --option <id> --note <text>` answers a park.
- The `warren` CLI on `main` reports version 0.19.3, the same as the last
  release, but the coordinator, steer and `--json` commands are not in any
  published package yet.

## Entries

### D1. How is the plugin packaged for two harnesses?

- **Question:** Do we copy GateReeve's `plugin-src/` build and separate
  marketplace branch, or ship something simpler?
- **Answer:** One plugin directory, `plugins/warren-coordinator/`, holds both
  manifests (`.claude-plugin/plugin.json` and `.codex-plugin/plugin.json`)
  and one shared `skills/` directory. The repository root carries the two
  marketplace files GateReeve uses, `.claude-plugin/marketplace.json` and
  `.agents/plugins/marketplace.json`, both named `warren`. Users add the
  marketplace straight from `TrentBrown/warren` on `main`.
- **Answered by:** agent
- **Options:** (a) GateReeve's source tree plus a build and a `marketplace`
  branch; (b) repository-local skills in `.claude/skills/` and
  `.agents/skills/`; (c) one shared plugin directory with both manifests.
- **Reversibility:** Moving to (a) later is a pure packaging change; the
  skill text is unchanged. (a) was rejected because the two packages here
  have no harness-specific files (no hooks), so a build step would only add
  drift and release work. (b) was rejected because a coordinator runs in any
  directory, not only inside this checkout.
- **Decision:** (c), following GateReeve's file names and manifest fields.

### D1a. Follow GateReeve's `plugin-src/` source layout

- **Question:** (Raised by the second design review.) The mandate names
  GateReeve's `plugin-src/` packaging convention. D1 skipped its source tree.
  Does the plugin follow it?
- **Answer:** Yes. The source follows GateReeve's tree for an additional
  plugin, and a generator assembles the per-harness packages:
  - source: `plugin-src/plugins/warren-coordinator/shared/skills/coordinator/`
    (the skill and its helper), `.../claude/.claude-plugin/plugin.json`,
    `.../codex/.codex-plugin/plugin.json`, and the catalogs
    `plugin-src/catalogs/claude/marketplace.json` and
    `plugin-src/catalogs/codex/marketplace.json`;
  - output, the same tree GateReeve's `marketplace` branch holds:
    `.claude-plugin/marketplace.json`, `.agents/plugins/marketplace.json`,
    `plugins/claude/warren-coordinator/` and `plugins/codex/warren-coordinator/`;
  - `bun run gen:plugins` writes the output; `bun run gen:plugins:check` fails
    when the committed output differs from the source, and rides inside
    `lint` the way `gen:cli-ref:check` does.
  The output is committed on `main` instead of a separate `marketplace`
  branch, so users add the marketplace straight from `TrentBrown/warren`
  with no release step. GateReeve's separate branch serves its signed
  release pipeline, which this plugin does not have.
- **Answered by:** agent
- **Options:** (a) D1's single directory with both manifests; (b) the
  `plugin-src/` tree with generated output on `main`; (c) the `plugin-src/`
  tree with a `marketplace` branch and a publish job.
- **Reversibility:** Moving the output to a branch later changes only the
  install doc's `--ref`. (c) was not chosen because a publish job is release
  machinery this change has no mandate for.
- **Decision:** (b). It supersedes D1's layout; D1's file names and manifest
  fields stand.

### D2. Names

- **Question:** What are the marketplace, plugin and skill called?
- **Answer:** Marketplace `warren`, plugin `warren-coordinator`, skill
  `coordinator`. Claude Code shows it as `warren-coordinator:coordinator`;
  Codex lists it as `warren-coordinator:coordinator`. Install IDs are
  `warren-coordinator@warren`.
- **Answered by:** agent
- **Options:** plugin `warren` with skill `coordinator`; plugin and skill
  both `warren-coordinator`.
- **Reversibility:** Renaming before the first release costs nothing; after
  it, users reinstall.
- **Decision:** As above. The plugin name says what it is, and the marketplace
  can hold later Warren plugins.

### D3. Which Warren CLI does the skill need, and how does it check?

- **Question:** The commands the skill teaches exist on `main` but in no
  published package. How does a session know its CLI is new enough?
- **Answer:** A capability probe, not a version compare. Preflight runs
  `warren coordinator list --limit 1 --json`. A `usage_error` record (exit
  2, unknown command) means the CLI predates #23; the skill stops and tells
  the human to install a CLI built from `main`. `warren doctor --json` checks
  reachability and the token. The install doc gives the from-source install
  until a release ships.
- **Answered by:** agent
- **Options:** compare `warren --version`; probe a command.
- **Reversibility:** Doc and skill text only.
- **Decision:** Probe. The version number did not move with these commands,
  so a version compare would pass on an old CLI.

### D4. How does the coordinator dispatch without blocking on the run?

- **Question:** `warren run --json` follows the run to its end. A coordinator
  needs the run ID and its turn back.
- **Answer:** The skill ships one small POSIX shell helper,
  `skills/coordinator/scripts/dispatch.sh`. It starts `warren run ... --json`,
  waits (at most 120 s) for the `spawned` record, prints that one record,
  then stops the CLI with SIGTERM; the run keeps going on the server, because
  the CLI only tails it. (SIGINT, the CLI's own detach, is ignored by a
  background job of a non-interactive `sh`, so the helper cannot rely on
  it.) If the CLI ends first, the helper prints the CLI's last record and
  exits with its code. The coordinator then watches with
  `wait --parent`/`runs --parent`.
- **Answered by:** agent
- **Options:** (a) the helper; (b) leave `warren run` following in the
  background, one process per worker; (c) add `warren run --detach` to the
  CLI in this change.
- **Reversibility:** When the CLI gains a detach flag, the skill switches to
  it and the helper is deleted.
- **Decision:** (a). (b) holds one event stream per worker against the
  server's stream capacity and duplicates the change feed. (c) is a CLI
  product change outside #32; it is filed as a follow-up.

### D5. Where does coordinator state live across a restart or compaction?

- **Question:** What must the session remember, and where?
- **Answer:** Warren is the durable store. The coordinator ID and the latest
  cursor stay in the conversation. After a restart or compaction the session
  finds its coordinator with `warren coordinator list --json` by its label (or
  the ID the human gives), confirms it with `coordinator show`, and re-reads
  `warren runs --parent <id> --json` as a new baseline. A lost cursor costs a
  repeat, never a miss. The one local file is the list of GateReeve workflow
  IDs this coordinator dispatched (D7), at
  `${XDG_STATE_HOME:-$HOME/.local/state}/warren-coordinator/<crd_id>.workflows`.
- **Answered by:** agent
- **Options:** a local state file for everything; Warren only; the
  conversation only.
- **Reversibility:** The workflow file goes away when GateReeve tags its
  dispatches with the coordinator (follow-up).
- **Decision:** As above, with the identity rule of D5a.

### D5a. How is the coordinator identified without ambiguity on resume?

- **Question:** (Raised by the first design review.) Two sessions can pick
  the same label. How does a resume avoid adopting another session's
  coordinator?
- **Answer:**
  - The label is unique by construction:
    `<repo>:<short purpose>:<UTC start time to the minute>`, for example
    `warren:cli-docs:2026-12-08T17:05Z`.
  - On start, the coordinator tells the human its ID (`crd_…`) and label
    in its first report, so the human can hand the ID back later.
  - Resume order: the ID the human gives, else the ID still in the
    conversation or its summary, else `warren coordinator list --json`
    matched on the exact label. Exactly one match is used. Zero or several
    matches: show the human each candidate (`id`, `label`, `createdAt`) and
    ask which one; never guess, and report no worker state until the human
    picks.
- **Answered by:** agent
- **Options:** a local file mapping the session to its ID; label-only
  matching; the rule above.
- **Reversibility:** Skill text only.
- **Decision:** As above. A session has no stable identity of its own that
  survives compaction in both harnesses, so the human and Warren hold it.

### D6. How does each harness wait?

- **Question:** How are changes noticed in Claude Code and in Codex?
- **Answer:**
  - Claude Code runs `warren wait --parent <id> --changed-since <cursor>
    --timeout 30m --json` as a background command and is woken when it ends:
    on a change or at the timeout. It re-arms after acting.
  - Codex has no background notice. Once per turn, before replying, it runs
    `warren runs --parent <id> --changed-since <cursor> --json`. It never
    sleeps in a loop to wait.
  - Both keep the returned `cursor`. Every return goes through one check:
    each listed worker's `attention` (`question`, `failed`, `pr_ready`,
    `stalled`) and, for GateReeve workflows, `gatereeve warren status`.
- **Answered by:** agent
- **Options:** a fixed polling interval in both; the #21 design.
- **Reversibility:** Skill text only.
- **Decision:** The #21 design, as written, plus D6a for governed workers.

### D6a. How does a governed worker wake the coordinator?

- **Question:** (Raised by the first design review.) Governed workers are not
  in `runs --parent`, so a park does not wake `wait --parent`. How does the
  coordinator hear of it promptly?
- **Answer:** A GateReeve park ends the workload run, so the run's own
  terminal state is the signal. For each governed workflow the coordinator
  reads the current workload run ID from `gatereeve warren status <wf>
  --json` (`.lifecycle.workloads[-1].runId`).
  - Claude Code also runs a background `warren wait <workload-run>
    --timeout 30m --json` per active workflow, next to the `wait --parent`.
    Either return wakes it. It then re-reads the status, because a
    continuation starts a new workload run, and re-arms.
  - Codex reads `gatereeve warren status <wf> --json` for each active
    workflow on every turn, next to `runs --parent --changed-since`.
- **Answered by:** agent
- **Options:** status polling only on a `wait --parent` return (the first
  design: up to 30 minutes late); a shorter `wait --parent` timeout; a wait
  per workload run.
- **Reversibility:** Removed when GateReeve tags dispatches with the
  coordinator (follow-up), because then `wait --parent` covers them.
- **Decision:** A wait per workload run.

### D6c. A governed workflow can change after its workload run ends

- **Question:** (Raised by the fourth design review.) After the workload run
  ends, GateReeve's host still moves the workflow, for example from
  `awaiting-ci` to `recorded-ready-pr` or `blocked-ci`. A wait on the run
  cannot see that. How does Claude Code wake for it?
- **Answer:** The skill ships a second helper, `scripts/wait-workflow.sh <wf>
  <last-status> [timeout-seconds]`. It reads `gatereeve warren status <wf>
  --json` every 10 s and returns as soon as `.workflow.status` differs from
  `<last-status>`, printing the status record; after the timeout (default
  1800 s) it prints `{"workflowId","status","timedOut":true}`. It extracts
  the field with `node`, which every `gatereeve` install has. Claude Code runs
  one per active governed workflow as a background command, in place of
  D6a's wait on the workload run, and re-arms it with the new status. Codex
  keeps reading the status once per turn.
- **Answered by:** agent
- **Options:** D6a's wait on the workload run (misses changes after the run
  ends); running GateReeve's host `coordinate` command from the coordinator
  (a second host controller next to the sweep's); a status poll in a helper.
- **Reversibility:** Skill text and one helper; both go away once GateReeve
  tags dispatches with the coordinator and its changes reach `runs --parent`.
- **Decision:** The helper. It supersedes D6a's wait mechanism; D6a's reason
  stands.

### D6b. Reports come from a full read, not from the change list

- **Question:** (Raised by the second design review.) `--changed-since`
  lists only changed workers. A question reported once and still open would
  drop out of later reports. How does a report stay true?
- **Answer:** The change list only decides when to look. Before each report
  to the human, the coordinator reads the full list, `warren runs --parent
  <id> --json` (and `gatereeve warren status <wf> --json` per active
  workflow), and reports every worker whose `attention` is non-empty, whether
  or not it changed, and every governed workflow whose `.workflow.status`
  needs the human: `parked` (a question), `recorded-ready-pr` (a PR to
  decide) or `blocked-ci` (a failure). It says "Nothing needs you" only when
  that full read has `data.needsAttention` 0 and no governed workflow is in
  one of those three states. (The third design review found that the first
  wording missed a governed ready PR.) It keeps the
  cursor from the change read, so the next wait still starts where the last
  one stopped.
- **Answered by:** agent
- **Options:** keep an unresolved-attention list in the conversation; a full
  read before each report.
- **Reversibility:** Skill text only.
- **Decision:** A full read. Warren already derives attention on every read,
  so the coordinator holds no list that could go stale.

### D7. How does GateReeve-governed dispatch fit?

- **Question:** When GateReeve is installed, what replaces `warren run`, and
  how are governed workers watched and answered?
- **Answer:** Use governed dispatch when `gatereeve` is on `PATH` and the
  human has a prepared issue and a grant for it. The skill never writes a
  grant: the human supplies the grant file and the host configuration path.
  It runs `gatereeve warren dispatch <prepared.json> --host-config <cfg>
  --grant <grant.json> --request-id <id>` in the background, records the
  `workflowId` from its first record in the local workflow file (D5), and
  watches with `gatereeve warren status <wf> --json`. A park arrives as a
  Warren question; the skill relays its question and options to the human
  and answers with `gatereeve warren answer <wf> --host-config <cfg> --option
  <id> --note "<the human's exact words>"`. Without GateReeve the skill uses
  `warren run --parent`.
- **Answered by:** agent
- **Options:** (a) always `warren run`; (b) governed dispatch when GateReeve
  is present, as above.
- **Reversibility:** Skill text only.
- **Decision:** (b). Governed runs are not tagged with the coordinator today,
  so they do not appear in `runs --parent`; the skill says so and checks
  them by workflow ID (D6a). A follow-up asks GateReeve to pass
  `coordinatorId` and `workflowId` at dispatch (gatereeve#267 covers the
  workflow ID).

### D7a. What does "--json everywhere" mean for GateReeve commands?

- **Question:** (Raised by the first design review.) The mandate says
  `--json` everywhere. `gatereeve warren dispatch` and `answer` have no
  `--json` flag.
- **Answer:** The rule is machine-readable output on every command the skill
  runs. Every `warren` command carries `--json` (the #22 contract), and the
  static check enforces it on every `warren` line in the skill. Of the
  GateReeve commands, `status` takes `--json` and the skill always passes
  it. `dispatch` and `answer` have no flag because they always print JSON
  lines (`{"workflowId","status":"admitted"}`, then observations; `answer`
  prints `{"workflowId",...}`); the skill names the fields it reads. The park
  to relay is `.lifecycle.parks[-1].record` in the status record: `question`,
  `options[].id`/`label`, `recommended`.
- **Answered by:** agent
- **Options:** add `--json` to the GateReeve commands; the rule above.
- **Evidence (2026-12-08):** with the installed `gatereeve` CLI,
  `gatereeve warren answer wf-x --option x --json` and `gatereeve warren
  dispatch ... --json` both fail with `error: unknown option '--json'`
  before doing anything. A command written with `--json` would not run, so
  the mandate's "real commands with --json, not prose" can only hold for
  them as "the JSON output each command has".
- **Reversibility:** When GateReeve adds `--json` to those commands, the
  skill passes it.
- **Decision:** As above. The static check enforces it both ways: every
  `warren` line and every `gatereeve warren status` line in the skill must
  carry `--json`, and a `gatereeve warren dispatch` or `answer` line must not,
  because that line would fail.

### D8. How does a coordinator see and answer an ungoverned worker's question?

- **Question:** The CLI cannot read a question. What does the skill do on
  `question` attention for a worker GateReeve does not govern?
- **Answer:** Today the questions that name a worker come from a GateReeve
  park (D7) or from Warren's own scope-change grant requests. A grant request
  is the human's decision, so the skill tells the human the worker has an
  open question and points them to the console's Questions page. It does not
  add a CLI command in this change; a follow-up asks for `warren questions`
  (list, show, answer) so the skill can relay the text itself.
- **Answered by:** agent
- **Options:** (a) add `warren questions` in this PR; (b) call the HTTP API
  with `curl` and the stored token; (c) send the human to the console.
- **Reversibility:** When `warren questions` ships, the skill switches to it.
- **Decision:** (c). (a) is a CLI product change outside #32's scope. (b)
  has the skill handle the bearer token, which the rules keep out of agent
  text.

### D9. Steering rules

- **Question:** How does the skill choose a steer kind, and what happens on a
  refusal?
- **Answer:**
  - The body is the human's exact words, sent on stdin (`-`) from a quoted
    heredoc, so nothing is paraphrased or re-quoted.
  - `answer` only for an open question the coordinator has the ID of, with
    `--question`. `guidance` only for advice that keeps the worker's task.
    Anything that adds, drops or swaps a deliverable, relaxes a constraint, or
    widens the files or repositories in play is `scope-change`.
  - When unsure, ask the human which they mean. Never send a scope change as
    guidance.
  - A refused scope change (exit 1, `disposition: "refused"`) filed a grant
    request: tell the human, and act only on their answer, through a new
    dispatch or a GateReeve amendment.
  - A 409 `state_transition_error` means the worker's harness reads steering
    only at spawn. Report it and offer: wait for the worker to end, or cancel
    and re-dispatch with the human's words in the new brief. Cancel only on
    the human's instruction.
- **Answered by:** agent
- **Options:** let the coordinator summarise the human; default unsure cases
  to guidance.
- **Reversibility:** Skill text only.
- **Decision:** As above; this is the #21 and #28 rule set.

### D10. Rules and reporting

- **Question:** What may a coordinator do without the human, and how does it
  report?
- **Answer:** It may dispatch the work the human asked for, read, wait and
  relay. It never merges, releases or deploys, and never cancels, re-dispatches
  or answers a question, without the human's instruction for that step. Each
  report is plain: one line per worker that needs the human (what happened,
  what they must decide, the link), and "Nothing needs you" with a count of
  running workers when that is true.
- **Answered by:** agent
- **Options:** let the coordinator merge green PRs; report only on change.
- **Reversibility:** Skill text only.
- **Decision:** As above.

### D11. T3 Code

- **Question:** What does the skill do when T3 Code's tools are present?
- **Answer:** Only when tools named `mcp__t3-code__*` (or the T3 tools the
  host lists) are present: put a Warren console link for each run in replies,
  `<console>/#/runs/<runId>`. The console origin is `WARREN_CONSOLE_URL` when
  set, else the `baseUrl` that `warren login` stored. Nothing else depends on
  T3, and without T3 the skill shows run IDs and PR URLs only.
- **Answered by:** agent
- **Options:** always print console links; never.
- **Reversibility:** Skill text only.
- **Decision:** As above.

### D12. How is the plugin tested?

- **Question:** What proves the plugin loads and its skill is discoverable in
  both harnesses, and that its commands stay true to the CLI?
- **Answer:** Three checks.
  1. `scripts/check-coordinator-plugin.ts` (static, runs in `bun test` and so
     in CI): manifests parse and agree on name and version, both marketplaces
     point at the plugin, the skill has valid front matter, and every
     `warren` command line in the skill and the doc names a real command and
     real flags of the commander program (`buildProgram`).
  2. `scripts/smoke-coordinator-plugin.ts` (`bun run smoke:coordinator-plugin`):
     for each harness found on `PATH`, add this checkout as a marketplace and
     install the plugin under a throwaway `HOME`, `CLAUDE_CONFIG_DIR` and
     `CODEX_HOME`, then assert `claude plugin details` lists the skill and
     `codex debug prompt-input` lists it. It reports a missing harness as
     `skipped`, and `--require-both` makes that a failure. It needs no login
     and no model call.
  3. A unit test for `dispatch.sh` against a stub `warren` on `PATH`.
- **Answered by:** agent
- **Options:** a CI job that installs both harnesses; local only.
- **Reversibility:** A CI job can be added later.
- **Decision:** Static and helper checks in CI through the existing test
  gate; the harness smoke runs locally and its output is the PR's evidence.
  A CI job would pin two third-party CLIs into the pipeline.

### D13. Where is the user doc?

- **Question:** Where do install and use instructions live?
- **Answer:** `docs/coordinator-skill.md`, linked from the plugin's
  `README.md` and from `docs/README.md` if it indexes guides. It covers
  install in each harness, the CLI it needs, first use, resume, and the
  smoke test.
- **Answered by:** agent
- **Options:** the plugin README only.
- **Reversibility:** Doc move with a tombstone line.
- **Decision:** As above.
