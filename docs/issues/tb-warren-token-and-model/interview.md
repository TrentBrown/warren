# Interview - tb-warren-token-and-model

**Feature start:** 2026-12-04
**Status:** concluded 2026-12-04

Goal run (autonomy `goal`), started light and raised to full rigor after the
independent brief review found that warren#6 is a security change (finding
F1, LIGHT_RIGOR_SECURITY_CHANGE). The human was not asked. Every entry below
was answered by the agent from the grant, gatereeve#219, warren#6, warren#7
and the code. `brief.md` keeps the earlier light-run record.

Each entry: **Question** / **Answer** / **Answered by:** `human | agent` /
**Decision**. An `agent` entry also records **Options:** and **Reversibility:**.

## Q1. Where does the redaction come from?

- **Question:** Write a new git-specific redactor, or reuse warren's existing
  secret scrubber?
- **Answer:** Reuse. `src/observability/event-scrub.ts` already holds the
  URL-userinfo pattern (`\w+://[^\s:@/]+:[^\s@/]+@`) and the GitHub token
  shapes inside one compiled `SECRET_PATTERN`, but only exports a JSON walker
  (`scrubSecrets`). Export a text entry point,
  `scrubSecretText(text, literals)`, that applies the same `SECRET_PATTERN`
  plus the literal secret values the caller holds. The grant names this file.
- **Answered by:** agent
- **Options:** (a) export a text scrubber from event-scrub; (b) a new regex in
  `src/workspace/git/`; (c) call `scrubSecrets(text, null)` directly.
- **Reversibility:** reversible; an added export and call sites.
- **Decision:** (a). (b) duplicates the pattern, which `check:dups` and the
  single-source rule discourage. (c) has no literal-value support.

## Q2. Which call sites are in scope?

- **Question:** The grant says "every clone, fetch and remote error message".
  Which paths count?
- **Answer:** Every place where a git command that carries a credential (in
  argv as URL userinfo, in a temporarily authenticated `origin`, or in the
  `GIT_CONFIG_*` `insteadOf` env from `gitCredentialGitEnv`) fails and its
  argv, stderr or rejection text becomes an exception message, a log line or
  an event payload. Survey (2026-12-04):
  - `src/runtime/k8s/workspace-init.ts`: `gitOrThrow` (argv + stderr), the
    repo-cache fallback warning, the top-level failure print. The reported
    leak.
  - `src/runtime/k8s/finalize-collect.ts`: push failure with a token-bearing
    origin (`reap_failed` message and stage trail).
  - `src/runtime/k8s/salvage.ts`: rescue push failure.
  - `src/runs/reap/pr-context.ts`: degraded fetch event (`error` field).
  - `src/projects/clone.ts`, `src/projects/refresh.ts`: clone, fetch and
    `set-head` stderr and spawn failures with the `insteadOf` credential.
  - `src/plan-runs/close-child-seed.ts`: push failure and spawn failure.
  - `src/runs/target-branch.ts`: `ls-remote` failure.
  - `src/runtime/local/finalize.ts` and `finalize-governed.ts`: push failure.
  - `src/runs/reap/salvage.ts`: rescue push failure.
  Paths that catch and discard the error (`auto-merge-snapshot.ts`,
  `outcome-facts.ts` fetch) leak nothing and are left alone.
- **Answered by:** agent
- **Options:** (a) only workspace-init; (b) workspace-init plus the paths the
  grant names; (c) every credentialed git path that surfaces text.
- **Reversibility:** reversible.
- **Decision:** (c). The grant says "every", and the same `insteadOf` rewrite
  can make git echo the authenticated URL from any of them.

## Q3. Which literal secrets are scrubbed?

- **Question:** Patterns cover URL userinfo and known token shapes. Should
  call sites also scrub the raw secret value?
- **Answer:** Yes, where the call site holds it (`cfg.token`, `intent.gitToken`,
  `gitCredential.secret`). A token in an unknown shape printed without
  userinfo is then still caught. Literals shorter than 8 characters are
  skipped so a short value cannot mangle ordinary words.
- **Answered by:** agent
- **Options:** patterns only; patterns plus literals; patterns plus every
  secret-named env value (`instanceEnvSecretPattern`).
- **Reversibility:** reversible.
- **Decision:** patterns plus literals. The env-wide matcher also redacts
  `*_URL` values such as the base URL, which would hide useful context in
  git errors. The workspace-init top-level print is the exception: it scrubs
  with the init container's own `WARREN_GIT_TOKEN` literal, which it reads
  from the same env.

## Q4. How is the actually-run model recorded?

- **Question:** Overwrite `runs.model`, or add a column for the observed
  model?
- **Answer:** Overwrite `runs.model` when the CLI's `system`/`init`
  envelope reports a non-empty `model` that differs from the stored value,
  and log the change at info. The declared value stays in
  `runs.rendered_agent_json`. warren#7 asks that "the run record should
  report the model that actually ran". A new column needs a schema migration
  in two dialects for no current consumer.
- **Answered by:** agent
- **Options:** overwrite; new `observed_model` column; event only.
- **Reversibility:** reversible; a later column can be added.
- **Decision:** overwrite.

## Q5. Is `cost_usd` priced against the wrong model?

- **Question:** Does warren price claude-code cost from `runs.model`?
- **Answer:** No. The bridge takes claude-code cost from the CLI's `result`
  envelope `total_cost_usd` (`src/core/usage-shape.ts`,
  `extractClaudeUsage`), which the CLI prices against the model it ran.
  Warren has no price table keyed by model. The wrong `runs.model` only
  misattributed per-model cost analytics (`src/runs/cost-analytics.ts`
  groups by `runs.model`), which Q4 fixes.
- **Answered by:** agent
- **Options:** change pricing; leave pricing and fix the attribution.
- **Reversibility:** n/a (finding).
- **Decision:** no pricing change; a test pins that the cost is the
  envelope's own number.

## Q6. Which CLI version, and how do future bumps happen?

- **Question:** Which `@anthropic-ai/claude-code` version replaces 2.1.150?
- **Answer:** `2.1.329`, published 2026-11-19, the newest release at least 14
  days old on 2026-12-04 (`latest` 2.1.337 and `stable` 2.1.332 are newer
  than two weeks). It still ships `install.cjs`, which both Dockerfiles run.
  Future bumps: update both Dockerfile pins together to a release at least
  two weeks old, confirm `install.cjs` still ships, and record the version in
  the PR. A comment above each pin says so.
- **Answered by:** agent
- **Options:** 2.1.329; `stable` 2.1.332; `latest`.
- **Reversibility:** reversible.
- **Decision:** 2.1.329.

## Q7. One PR or two?

- **Question:** One PR covering both issues, or one per issue?
- **Answer:** One PR with one commit per issue. A GateReeve run covers one
  branch, and the changes touch disjoint files, so splitting adds a second
  run without making review simpler.
- **Answered by:** agent
- **Options:** one PR; two PRs.
- **Reversibility:** reversible; the commits can be split.
- **Decision:** one PR.

## Q8. What does `--model` receive?

- **Question:** Which value reaches `claude --model`?
- **Answer:** The resolved `frontmatter.model` the adapter already receives
  in `AdapterSpawnContext.frontmatter` (override > project default > agent,
  folded at dispatch). Trimmed; omitted when absent or blank, so the CLI
  default applies exactly as today.
- **Answered by:** agent
- **Options:** pass when set; always pass a default.
- **Reversibility:** reversible.
- **Decision:** pass when set.
