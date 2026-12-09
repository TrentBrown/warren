# Decision Scratchpad - tb-coordinator-skill

**Feature start:** 2026-12-08

Working record of decisions made during this feature's lifetime. Append entries
across delivery branches and sessions. Triage at each PR boundary; promoted
entries are appended to `decisions.md`.

Each entry records **Answered by:** `human | agent`. Agent entries also record
their alternatives and **Reversibility:**; goal runs publish them on the PR.

## S1. Settle design review round 5 by judgment (2026-12-08)

- **Context:** Design review rounds 3, 4 and 5 repeated one finding: the
  mandate's "--json everywhere" should apply to `gatereeve warren dispatch`
  and `answer`. Both commands refuse `--json` ("unknown option"). Round 5
  also asked the Delivery section to list the `done` and `merged` reports.
  A sixth round would park the run.
- **Decision:** Approve the design with an autonomous-evaluator judgment:
  both findings dispositioned `unsupported` with a mandate rebuttal that
  addresses the goal and all seven constraints. The static check enforces
  `--json` on every `warren` and `gatereeve warren status` line and refuses
  it on the two GateReeve commands that would fail with it.
- **Answered by:** agent
- **Alternatives:** wrap the two GateReeve commands in a helper that takes
  and drops `--json` (satisfies the wording, adds a misleading flag); drop
  governed dispatch from the skill (breaks the goal); run round 6 and park.
- **Reversibility:** A human can amend the design; the judgment is recorded
  on the run with its evidence.

## S2. Console origin without reading the client config (2026-12-08)

- **Context:** D11 said the console origin falls back to the base URL that
  `warren login` stored. That file, `~/.warren/client.json`, also holds the
  token, and the skill's rules keep the token out of agent reads.
- **Decision:** The skill uses `$WARREN_CONSOLE_URL`, else
  `$WARREN_BASE_URL`, else asks the human once. It never reads the client
  config.
- **Answered by:** agent
- **Alternatives:** read only `baseUrl` from the file (the agent still opens
  a file with the token in it).
- **Reversibility:** Skill text only.

## S3. Gate guards for the plugin (2026-12-08)

- **Context:** The plugin is Markdown, JSON and shell. Biome only covers
  `src/` and `scripts/`.
- **Decision:** The TypeScript scripts follow every repository gate; the
  plugin files are held by `gen:plugins:check` (in `lint`) and the static
  check (in `bun test`). The docs page is not added to the prose budget list.
- **Answered by:** agent
- **Alternatives:** add the new doc to `scripts/prose-budgets.json`.
- **Reversibility:** Add the doc to the prose list later.

## S4. Settle spec review round 1 by judgment (2026-12-08)

- **Context:** Spec review round 1 repeated the two design-gate findings:
  `--json` on `gatereeve warren dispatch` and `answer`, and the `done` and
  `merged` manager reports.
- **Decision:** Authorize implementation with an autonomous-evaluator
  judgment that reuses the design gate's evidence and mandate rebuttal.
- **Answered by:** agent
- **Alternatives:** another spec round on the same facts.
- **Reversibility:** A human can amend the spec; the judgment is on the run.

## S5. Preflight signals corrected by running the CLI (2026-12-08)

- **Context:** The spec's failure model said `warren doctor` exits 3 or 4 and
  an old CLI prints a `usage_error` record. Running the CLI against a closed
  port and the released 0.19.3 CLI showed: `doctor --json` exits 1 with
  failed checks; `coordinator list --json` exits 3 or 4; the old CLI exits 2
  with plain text and no JSON.
- **Decision:** The skill's preflight runs `warren coordinator list --limit 1
  --json` and reads its exit code (2, 3, 4), then `warren doctor --json` for
  the failed checks. Spec amendment 1 records the corrected signals. The
  skill also stopped telling the agent to look inside the GateReeve host
  configuration for `ledgerRoot`; it asks the human, since the rules forbid
  reading that file.
- **Answered by:** agent
- **Alternatives:** keep `doctor` as the only probe (misses the old-CLI
  signal, which is exit 2 on the command itself).
- **Reversibility:** Skill text and one spec amendment.

## S6. Spec reviews 2 to 4, and the amendment (2026-12-08)

- **Context:** Rounds 2 and 3 found real gaps: no criterion for the
  preflight, the plan's PR order, failed status reads, and the `done` and
  `merged` reports. Round 4 left only the `--json` reading and a reading of
  "review round 1" as the first planning review.
- **Decision:** Fix the gaps (spec amendments 1 to 3, design change 1, plan
  P8), open draft PR #33 before any boundary review, and record the
  amendment with an autonomous-evaluator judgment that rebuts the two
  readings. "Review round 1" with "check arguments stable across rounds"
  names the boundary review, the only review that takes check arguments.
- **Answered by:** agent
- **Alternatives:** a fifth spec round on the same readings; park.
- **Reversibility:** A human can amend the spec or ask for a different
  reading; the judgment is on the run.

## S7. Boundary review round 1 fixes (2026-12-08)

- **Context:** Both reviewers failed round 1. Findings: a governed worker
  is refused a `--parent` steer; the full read and the resume step left out
  governed workflows in Claude Code; `dispatch_no_output` reported exit 1
  while the helper exited with the CLI's code; the static check accepted an
  unknown subcommand under a known group and `--output json` in place of
  `--json`; no hosted-CI plan; and `auto-merge.yml` would arm a squash
  auto-merge on an owner PR once it is marked ready.
- **Decision:** Fix each in the skill, the helper and the check, with tests.
  Add the `no-automerge` label to PR #33 before it is marked ready, so the
  mandated end state stays a ready, unmerged PR. Bind the hosted `ci` job as
  the required check (`validation.ciRequiredChecks`); the check commands and
  their arguments stay the same across rounds. The dispatch race the Claude
  reviewer rated low is fixed too: a CLI that exits right after spawning is
  reported as spawned.
- **Answered by:** agent
- **Alternatives:** keep the PR in draft (the mandate's end state is a ready
  PR); rely on the fork having no `AUTO_MERGE_APP_ID` (true today, but not a
  guarantee).
- **Reversibility:** Remove the label when the human wants auto-merge.

## S8. Rounds 3 and 4: close the drift-check parsing class (2026-12-08)

- **Context:** Rounds 3 and 4 each found another shell form the drift check
  parsed wrongly: words after a redirection, a command after an attached
  `;`, and commands inside `$(…)` or behind `nohup` or `VAR=x`. None of
  these forms appears in the skill or the doc today.
- **Decision:** Fix the parser for those forms and make it fail closed: a
  `warren` or `gatereeve` command the parser cannot attribute is reported,
  never passed. Also give the helper tests a 30 s default timeout, after
  one hit Bun's 5 s default under host load inside the verification runner.
- **Answered by:** agent
- **Alternatives:** a full shell parser dependency (a new runtime
  dependency for a doc check).
- **Reversibility:** Script and test changes only.

## S9. Round 6 hand-back: continue and simplify the checker (2026-12-08)

- **Context:** The run parked at boundary review round 6. Rounds 3 to 6 each
  found another shell form the drift checker's reader got wrong. None of the
  forms was in the skill or the doc.
- **Decision:** Trent chose "Continue + simplify checker (Recommended)",
  relayed by his manager thread and recorded as `review-rounds continue`.
  The checker's shell reader is replaced by one strict rule. A fenced line
  that runs `warren` or `gatereeve` must be one plain command, with only a
  trailing comment and a stdin feed allowed. The doc's `warren login`
  example now uses a here-string instead of a pipe.
- **Answered by:** human
- **Reversibility:** Script, test and doc changes only.

## S10. Round 7: any bare mention counts (2026-12-08)

- **Context:** Round 7 found that the strict rule only recognised `warren`
  after known operators and wrappers, so `if warren …`, `{ warren …; }`,
  `timeout 60 warren …` and `sh -c 'warren …'` were skipped. The doc
  extractor also read a `<<<` here-string as a heredoc opener.
- **Decision:** Invert the detection. Any bare or quoted `warren` or
  `gatereeve` word makes the line a candidate, and only `claude`, `codex`,
  `git` and `command -v` may name them as arguments. A path-qualified or
  quoted first word is refused. The extractor's heredoc pattern excludes
  `<<<`.
- **Answered by:** agent
- **Alternatives:** keep adding keywords to the command-position list (the
  pattern rounds 3 to 7 showed does not converge).
- **Reversibility:** Script and test changes only.

## S11. Round 8: no exempt head with shell syntax; read heredoc bodies (2026-12-08)

- **Context:** Round 8 found that an exempt head (`git`, `claude`,
  `codex`) skipped the syntax check, so `git … && warren …` passed. It also
  found that a heredoc opener inside a comment, or an interpreter heredoc,
  made the extractor skip the lines that followed.
- **Decision:** An exempt head passes only as one plain command. The
  extractor no longer skips heredoc bodies; every body line is read like any
  other line, so a body that runs warren is held to the rule and prose
  passes.
- **Answered by:** agent
- **Alternatives:** recognise heredocs more precisely (each refinement left
  another gap).
- **Reversibility:** Script and test changes only.

## S12. Round 9: quoted option words; steer bodies are stdin (2026-12-09)

- **Context:** Round 9 found that a whole quoted option word
  (`"--reason=x"`) skipped the flag check. It also found that reading every
  heredoc body, the round-8 fix, made a realistic steer message that names
  warren fail the check.
- **Decision:** Flags are recognised after quotes are removed. A heredoc
  body is skipped only when it is the stdin of a bare `warren` or
  `gatereeve` command, with the opener found outside the line's comment.
  Interpreter heredoc bodies are still checked.
- **Answered by:** agent
- **Alternatives:** keep reading every body (false positives on steer
  messages); skip every body (round 8's false pass).
- **Reversibility:** Script and test changes only.

## S13. Round 10: quoted --json (2026-12-09)

- **Context:** Round 10 found that a quoted `"--json"` reached the
  `--json` checks still quoted, so `gatereeve warren dispatch … "--json"`
  passed although the command refuses the flag.
- **Decision:** The check removes quotes from every argument once, as the
  shell does, before all flag and `--json` checks.
- **Answered by:** agent
- **Alternatives:** none worth keeping; the shell semantics are clear.
- **Reversibility:** Script and test changes only.

## S14. Round 11: plain path words; positional arity (2026-12-09)

- **Context:** Round 11 found that a quoted `"coordinator show"` word was
  joined into a command path. Both reviewers also noted, as non-blocking,
  that extra positional words (`warren runs list`) were not checked.
- **Decision:** A command path is built only from plain words without
  whitespace. Each command's positional arguments are counted (flags and the
  values they take are skipped) and checked against the command's declared
  arguments. The per-line checks moved to
  `scripts/coordinator-plugin-commands.ts` to keep every new file under the
  code-health 200-line limit.
- **Answered by:** agent
- **Alternatives:** leave arity for a follow-up (both reviewers raised it).
- **Reversibility:** Script and test changes only.

## S15. Round 12: whole shell words and one argument parser (2026-12-09)

- **Context:** Round 12 found two regressions of the round-11 arity check:
  `--reason="two words"` was split into fragments, and the `--`
  end-of-options marker was not handled. The Claude reviewer also noted
  that an option value starting with `-` (or equal to `--json`) was read as
  a flag.
- **Decision:** The tokenizer reads whole shell words, including mixed
  quoted and unquoted parts. One argument parser reads options the way
  commander does: a valued option takes the next word, `--flag=value` takes
  none, and every word after `--` is positional. The flag checks, the
  `--json` check and the arity count all use its result.
- **Answered by:** agent
- **Alternatives:** separate fixes per symptom (the pattern that kept
  producing new gaps).
- **Reversibility:** Script and test changes only.

## S16. Round 13: one quote-aware scan of the line (2026-12-09)

- **Context:** Round 13 found that the whole-word tokenizer hid an operator
  attached to a quoted word (`"$URL";`), that `--json=x` counted as
  `--json`, and that comment detection still used the old tokenizer.
- **Decision:** Shell syntax and the comment start are found by one scan of
  the line that tracks quotes as the shell does: an unquoted operator, or a
  `$(` or backtick outside single quotes, makes the line not plain. Only the
  exact switch `--json` satisfies the `--json` rule. GateReeve lines use the
  same argument parser, with GateReeve's valued options.
- **Answered by:** agent
- **Alternatives:** keep per-word syntax checks (each tokenizer change left a
  new gap).
- **Reversibility:** Script and test changes only.

## S17. Round 14: PR evidence and three non-blocking fixes (2026-12-09)

- **Context:** In round 14 Claude passed and Codex returned UNAVAILABLE,
  because the PR description, which must quote the smoke output, was not in
  the bound evidence. The non-blocking findings were: the skill's preflight
  told the session to stop on any non-zero exit, `command -v gatereeve`
  included, though GateReeve is optional; a quoted helper path bypassed the
  helper check; and a boolean switch written `--flag=value` passed.
- **Decision:** Verification gains one check that reads PR #33 and asserts
  the quoted smoke output, the listed test methods and agent decisions, the
  open state and the `no-automerge` label. The skill stops only on a
  non-zero exit of `warren coordinator list`, and a missing `gatereeve`
  just means ungoverned dispatch. The checker accepts a quoted helper path
  and reports a value given to a known boolean switch.
- **Answered by:** agent
- **Alternatives:** leave the PR description outside the evidence (the
  reviewer cannot assess it).
- **Reversibility:** Verification configuration, skill text, script and
  test changes.

## S18. Round 15: helpers run directly (2026-12-09)

- **Context:** Round 15 found that a helper run through an interpreter
  (`sh "$DIR/scripts/dispatch.sh" …`) was not recognised, so its flags were
  not checked. Both reviewers also noted that helper lines did not check a
  value given to a boolean switch.
- **Decision:** A skill helper path counts as a mention, so a line that
  names one must run it directly. Helper lines get the same `--flag=value`
  check as warren lines.
- **Answered by:** agent
- **Alternatives:** recognise interpreters (each new form would need one).
- **Reversibility:** Script and test changes only.

## S19. Round 16: helper basenames (2026-12-09)

- **Context:** Round 16 found that a helper run by its bare name through an
  interpreter (`sh dispatch.sh …`) still escaped the check.
- **Decision:** A helper counts as a mention by name or by path, and a first
  word whose file name is `dispatch.sh` or `wait-workflow.sh` is the helper.
- **Answered by:** agent
- **Alternatives:** none worth keeping.
- **Reversibility:** Script and test changes only.

## S20. CI's coverage step was clipped by spawnSync's 1 MiB buffer (2026-12-09)

- **Context:** After main (#34) merged in, the hosted `ci` job failed twice
  with `check:coverage:ci exited with code 1`, no failing test, the floors
  met and no bun summary. `scripts/check-coverage.ts` captures bun's output
  with `spawnSync`, whose default `maxBuffer` is 1 MiB. CI prints a line per
  test; with both PRs' tests the capture reached 1,057,925 bytes, the child
  was killed, and the signal mapped to exit 1. Each PR alone stayed under.
  Locally the same command passes (less output per test).
- **Decision:** Fix it here: `maxBuffer` of 256 MiB, and a spawn error
  (such as `ENOBUFS`) is named in the output instead of a bare exit 1. The
  next PR to land on main would otherwise hit the same failure.
- **Answered by:** agent
- **Alternatives:** shorten test output; split the PR's tests; leave it for
  a separate PR (main would stay one test away from a red CI).
- **Reversibility:** One constant and one message in a repository script.
