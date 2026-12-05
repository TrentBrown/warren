# Brief - tb-warren-token-and-model

P0 thread 3 of TrentBrown/gatereeve#219: TrentBrown/warren#6 and
TrentBrown/warren#7. Light rigor, goal autonomy. One PR into `main`, one
commit per issue, unmerged.

## Goal

1. **warren#6 (token leak).** No git credential reaches an error message, a
   log line or a run event when a credentialed clone, fetch or push fails.
   Today the k8s `workspace-init` container prints
   `https://x-access-token:<token>@github.com/...` (from both the git argv and
   git's stderr) when a clone fails. After the change, every such message is
   passed through warren's existing secret scrubber (the URL-userinfo and
   token-shape patterns in `src/observability/event-scrub.ts`), plus the
   literal credential value where the call site holds it. A test proves a
   failed clone's message carries no token.
2. **warren#7 (model override ignored).**
   - The `claude-code` adapter passes the resolved `frontmatter.model` to
     `claude --model` when it is set, the way the `pi` adapter does.
   - The run record reports the model that actually ran: the bridge reads the
     `model` field of the CLI's `system`/`init` envelope and, when it differs
     from `runs.model`, updates `runs.model` to it.
   - `cost_usd` pricing is checked. For claude-code it comes from the CLI's
     own `total_cost_usd` (priced by the CLI against the model it ran), so
     warren does not reprice by `runs.model`. Only per-model cost analytics
     were misattributed, and recording the actual model fixes that.
   - The pinned `@anthropic-ai/claude-code@2.1.150` in `Dockerfile` and
     `deploy/docker/Dockerfile.agent` moves to `2.1.329` (published
     2026-11-19, at least two weeks old on 2026-12-04). A comment beside the
     pin says how future bumps happen.

## Scope

In:

- A shared credential-redaction helper for git error text that reuses the
  event scrubber's patterns (exported from `src/observability/event-scrub.ts`).
- Applying it where credentialed git output becomes an error, log or event:
  `src/runtime/k8s/workspace-init.ts` (git errors, the repo-cache fallback
  warning and the top-level failure print), `src/runtime/k8s/finalize-collect.ts`
  and `src/runtime/k8s/salvage.ts` (push failures with a token-bearing
  origin), `src/runs/reap/pr-context.ts` (degraded-fetch event),
  `src/projects/clone.ts` and `src/projects/refresh.ts` (clone/fetch stderr
  with an `insteadOf` credential), `src/plan-runs/close-child-seed.ts`,
  `src/runs/target-branch.ts`, `src/runs/reap/salvage.ts`, and
  `src/runtime/local/finalize.ts` and `finalize-governed.ts` where they surface git stderr from a
  credentialed spawn.
- `src/runtime/adapters/claude-code.ts` `--model`; a bridge hook and a narrow
  runs-repo write for the observed model.
- The two Dockerfile pins and the bump note; the container-layout note in
  `docs/design/runtime-and-supervisor.md` if it needs the bump procedure.
- Tests for each behavior.

Out:

- The GateReeve side of warren#7 (explicit model in the dispatch request and
  grant). It waits for P0 thread 1.
- Redacting secrets in the events repository's `append` generally
  (TrentBrown/warren#8, P1).
- Changing how cost is priced or the `cost_basis` vocabulary.
- Revoking or rotating any credential.

## Failure model

Handled: git failure text that embeds a credential as URL userinfo or as a
known token shape (`ghs_`, `ghp_`, `github_pat_` and the other scrubber
shapes), and, where the caller holds it, the literal secret value. Outside
the model: a credential git prints in some other form that matches no
pattern and is not held literally by the call site.

## Findings log

- 2026-12-04: Read gatereeve#219, warren#6 and warren#7. `workspace-init`
  leaks through both `args.join(" ")` (the auth URL is an argv element) and
  git stderr in `gitOrThrow`. `src/projects/clone.ts` passes the credential
  as an `insteadOf` env rewrite, which git can echo back as the rewritten URL
  in "unable to access" errors, so it is in scope too.
- 2026-12-04: claude-code cost is the CLI's `total_cost_usd`
  (`src/core/usage-shape.ts`); warren never prices by `runs.model`.
  `runs.model` is the declared model frozen at dispatch.
- 2026-12-04 (Answered by: agent): one PR with one commit per issue rather
  than two PRs. Options: one PR, or two PRs on two branches. One GateReeve run
  covers one branch; two PRs would need a second run for no review benefit,
  since the changes do not overlap. Reversible: the commits can be split.
- 2026-12-04 (Answered by: agent): when the CLI reports a model different
  from the declared one, overwrite `runs.model` with the actual model and log
  the difference. Options: overwrite; add a new column. The issue asks that
  "the run record should report the model that actually ran"; the declared
  value stays in `rendered_agent_json`. A new column would need a migration
  (a tripwire) for no current consumer. Reversible.
- 2026-12-04 (Answered by: agent): CLI pin `2.1.329`. `latest` is 2.1.337
  and `stable` 2.1.332, both under two weeks old; 2.1.329 is the newest
  release at least 14 days old and still ships `install.cjs`.
- 2026-12-04: The brief review found warren#6 is a security change, so the
  run was raised to full rigor. `interview.md`, `design.md`, `spec.md`,
  `plan.md` and `issues.md` now control; this brief is the light-run record.
  Scope above was aligned with interview Q2 (adds `finalize-governed.ts`).
