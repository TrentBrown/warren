# Spec - tb-warren-token-and-model

**Feature:** `tb-warren-token-and-model`
**Created:** 2026-12-04

## Summary

Fix TrentBrown/warren#6 and TrentBrown/warren#7 (design.md):

- A failed credentialed git command never puts its credential into an error
  message, log line or run event, within the failure model below.
- The `claude-code` adapter passes the resolved model to `claude --model`,
  and `runs.model` reports the model the CLI says it ran.
- The agent and control-plane images pin `@anthropic-ai/claude-code@2.1.329`.

## Definition of Done

The global Definition of Done in the software development workflow applies.
It is `resources/protocol/DEFINITION-OF-DONE.md` in the workflow plugin, and
boundary reviewers receive it with the review packet. Project-specific:

- `bun run check:all` passes on the final head (the repo's 12 gates).
- No migration, wire-type, HTTP-route or CLI-surface change.

## Failure model

Handled conditions:
- FM1. A git clone, fetch, push, `ls-remote` or `remote set-head` that
  carries a credential as URL userinfo in argv, in a temporarily
  authenticated `origin`, or through the `GIT_CONFIG_*` `insteadOf`
  rewrite from `gitCredentialGitEnv`, fails, and git's argv, stdout, stderr
  or the spawn error contains the credential as URL userinfo, as a token in
  one of the scrubber's known shapes, or as the literal secret value held by
  the call site (at least 8 characters).
- FM2. The call sites listed in interview.md Q2.
- FM3. A claude-code run whose resolved `frontmatter.model` is set, blank or
  absent.
- FM4. A claude CLI whose stream-json `system`/`init` envelope carries a
  string `model` field, or carries none.

Outside the model:
- A credential printed in an unrecognized shape that the call site does not
  hold literally is not detected; it is out of scope and tracked as residual
  risk in design.md (Open risks).
- A credential that reaches the events repository through a path other than
  the FM2 call sites belongs to TrentBrown/warren#8.
- An init envelope without a string `model` leaves `runs.model` unchanged
  (the declared value), which is today's behavior, and logs nothing.
- A failed `setModel` write is logged at warn and the bridge continues; the
  run keeps its declared model.

## Acceptance Criteria

- **AC1.** When the k8s `workspace-init` direct clone fails with git output
  containing `https://x-access-token:<token>@github.com/...`, the thrown
  `WorkspaceMaterializationError` message and the process's printed error
  contain no `<token>` and no URL userinfo (FM1).
- **AC2.** When the `workspace-init` repo-cache mirror clone or fetch fails
  the same way, the fallback warning it logs contains no token (FM1).
- **AC3.** At each other FM2 call site, a credentialed git failure whose
  output contains the credential yields an error message, log line and event
  payload with no credential (FM1, FM2). Each site has its own test that
  drives the failure through the site's injected spawn, exec or git runner
  and asserts on every text the site surfaces.
- **AC4.** `scrubSecretText` redacts URL userinfo, the known token shapes and
  held literals of at least 8 characters, leaves a literal under 8
  characters and ordinary text unchanged, and the event scrubber's existing
  behavior is unchanged (its tests still pass).
- **AC5.** A claude-code spawn with `frontmatter.model` set to a non-blank
  value has `--model <trimmed value>` in its argv; with the model blank or
  absent, the argv has no `--model` (FM3).
- **AC6.** When a persisted event's payload is a `system`/`init` envelope
  with a non-empty string `model` that differs from the run's `model`, the
  run row's `model` becomes that value; when it matches, or the field is
  absent or not a string, the row is not written (FM4). When the write
  fails, the bridge logs a warning naming the run and continues.
- **AC7.** The claude-code run's `cost_usd` is the `total_cost_usd` of its
  `result` envelope, independent of `runs.model`.
- **AC8.** `Dockerfile` and `deploy/docker/Dockerfile.agent` pin
  `@anthropic-ai/claude-code@2.1.329`, and a comment beside each pin states
  how to bump it (both together, a release at least two weeks old, confirm
  `install.cjs` still ships).
- **AC9.** After the PR opens, a comment on TrentBrown/gatereeve#219, on
  TrentBrown/warren#6 and on TrentBrown/warren#7 each gives the PR link and
  the PR head SHA at the time of commenting (3 comments).
- **AC10.** The delivered PR targets `main` of TrentBrown/warren, is open,
  not a draft, and not merged.

## Rubric

| # | Criterion | Pass | Fail | Evidence |
|---|-----------|------|------|----------|
| R1 | AC1 direct clone failure | Test fails the clone with stderr carrying both `https://x-access-token:<T>@github.com/...` and the bare value `<T>`, and argv carrying the auth URL, where `<T>` is a held literal of at least 12 characters in no known token shape; a second case uses a `ghs_`-shaped token; thrown message and printed error contain neither `<T>` nor `x-access-token:` | Pass condition not met (including a missing test or missing evidence) | `bun test src/runtime/k8s/workspace-init*.test.ts` output |
| R2 | AC2 repo-cache fallback warning | Test fails the mirror clone and the mirror fetch with the unknown-shape literal in argv (auth URL) and in stderr (as userinfo and bare); captured log lines contain no credential | Pass condition not met (including a missing test or missing evidence) | Test output |
| R3 | AC3 other FM2 sites | Every FM2 site other than workspace-init has a test that fails its credentialed git command with an unknown-shape held literal (at least 12 characters) present, both as URL userinfo and bare, in every channel that site copies into surfaced text (stderr, stdout, argv or the spawn error, as the site uses them), and asserts that each error message, log line and event payload the site produces contains neither the literal nor URL userinfo | At least 1 FM2 site lacks such a test, a test omits a channel the site surfaces, or a test finds a credential | Test output and diff |
| R4 | AC4 scrubber entry point | Unit tests cover userinfo, token shape, literal of at least 8 characters, literal under 8 characters, plain text; existing event-scrub tests pass unchanged | Pass condition not met (including a missing test or missing evidence) | `bun test src/observability/` output |
| R5 | AC5 `--model` argv | Tests for set, blank and absent model | Pass condition not met (including a missing test or missing evidence) | `bun test src/runtime/adapters/claude-code.test.ts` |
| R6 | AC6 observed model | Tests: differing model writes; equal model, missing field, non-string field do not write; a failing write logs a warn entry with the run id and the bridge keeps processing later events | Pass condition not met (including a missing test or missing evidence) | `bun test src/runs/stream/` output |
| R7 | AC7 cost source | A test shows a run with declared model A and a `result` envelope `total_cost_usd` X persists `cost_usd` X after an init envelope reports model B | Pass condition not met (including a missing test or missing evidence) | Test output |
| R8 | AC8 CLI pin | Both files pin 2.1.329 with the bump comment; `npm view @anthropic-ai/claude-code@2.1.329 time` shows publication at least 14 days before 2026-12-04 | Pass condition not met (including a missing test or missing evidence) | Diff and npm output |
| R9 | DoD gates | `bun run check:all` passes on the final head, and every hosted CI check on the PR head has completed successfully | Pass condition not met, including a red, pending or absent CI check | Gate log and CI checks |
| R10 | AC9 issue comments | 3 comments exist (gatereeve#219, warren#6, warren#7), each with the PR URL and the PR head SHA | At least 1 of the 3 comments missing, or without the URL or SHA | Comment URLs |
| R11 | AC10 PR state | `gh pr view` shows base `main`, state OPEN, isDraft false, not merged | Pass condition not met | `gh pr view --json baseRefName,state,isDraft,mergedAt` output |

## Changes

Append spec amendments here. Do not remove or weaken original criteria.
