# Design - tb-warren-token-and-model

**Status:** draft

## Problem

1. **warren#6.** When a credentialed git command fails, warren copies its
   argv and stderr into error messages, logs and run events. In the k8s
   `workspace-init` container the clone URL is
   `https://x-access-token:<token>@github.com/...`, so a failed clone prints
   the token into the pod log. Other host-side paths authenticate through a
   temporarily rewritten `origin` or a `GIT_CONFIG_*` `insteadOf` rewrite,
   and git can echo the authenticated URL back in their errors too.
2. **warren#7.** The `claude-code` adapter never passes `--model`, so the
   CLI runs its own default model while `runs.model` records the declared
   one. On Playpen all 24 recent claude-code runs read `claude-sonnet-4-6`
   while their event streams show `claude-sonnet-5-5`. The agent image pins
   an old CLI (`2.1.150`).

## Intent

- No git credential reaches an error message, log line or run event from a
  failed credentialed git command (interview Q2, Q3).
- A per-run or agent model choice reaches the claude CLI, and the run record
  shows the model that actually ran (Q4, Q8).
- Cost stays the CLI's own number; per-model analytics read the true model
  (Q5).
- The image ships a current CLI, with a stated bump procedure (Q6).

## Chosen shape

**Redaction (warren#6).**

- `src/observability/event-scrub.ts` exports
  `scrubSecretText(text: string, literals?: readonly (string | undefined)[]): string`.
  It replaces each held literal of at least 8 characters, then applies the
  existing `SECRET_PATTERN` (URL userinfo, GitHub and other token shapes).
  One pattern, two entry points (Q1).
- Each credentialed git failure site in interview Q2 passes its message
  through `scrubSecretText` with the credential it holds, before it throws,
  logs or records it. In `workspace-init`, `gitOrThrow` takes the token, and
  the top-level catch scrubs with `WARREN_GIT_TOKEN` from the env.
- Tests: a failed clone in `workspace-init` (direct and repo-cache paths)
  produces a message and log with no token, and the same for each other site
  with a test seam.

**Model (warren#7).**

- `claudeCodeAdapter.buildSpawnCommand` appends `--model <m>` when the
  trimmed `ctx.frontmatter?.model` is non-empty (Q8).
- A new `src/runs/stream/observed-model.ts` reads a persisted event whose
  payload is `{type: "system", subtype: "init", model: <string>}`. When the
  model is non-empty and differs from the run's `model`, it writes it through
  a new `RunsRepo.setModel(id, model)` and logs the change. Best-effort:
  a failure is logged and never stops the bridge. The bridge calls it once
  per persisted event, beside the usage extraction (Q4).
- Cost pricing is unchanged (Q5).

**CLI pin.** Both Dockerfiles pin `@anthropic-ai/claude-code@2.1.329` with a
comment stating the bump rule (Q6).

## Alternatives considered

- A git-only redactor in `src/workspace/git/`: duplicates the pattern (Q1).
- Scrubbing every secret-named env value: also hides `*_URL` context (Q3).
- An `observed_model` column: needs a migration with no consumer (Q4).
- Two PRs: no review benefit (Q7).

## Constraints

- File-size budget: new files at most 500 lines; `src/db/repos/runs.ts`
  sits at the cap, so `setModel`'s body lives in a sibling module and the
  class keeps a short delegate.
- Biome cognitive-complexity ceiling 15; layer rules (domain modules may
  import `src/observability/`).
- No migration, no wire-type change, no HTTP surface change.
- The GateReeve side of warren#7 is out of scope; so is warren#8 (general
  redaction inside the events repository's `append`).

## Open risks

- A credential git prints in a shape that matches no pattern and that the
  call site does not hold literally stays visible. Bounded by Q3.
- The init envelope's `model` field name is the CLI's; a future CLI that
  renames it leaves `runs.model` at the declared value (today's behavior).
- The image bump is not exercised by the unit suite; an image build and a
  live run are needed to prove `install.cjs` still wires the binary.

## Changes
