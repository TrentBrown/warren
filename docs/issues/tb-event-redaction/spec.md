# Spec - tb-event-redaction

**Feature:** `tb-event-redaction`
**Created:** 2026-12-05

## Summary

Fix TrentBrown/warren#8 (design.md): `EventsRepo.append` scrubs credentials
from every event payload before it is stored, so no writer can store one
raw, while stored-row readers keep working and non-secret audit data
survives.

## Definition of Done

The global Definition of Done in the software development workflow applies.
It is `resources/protocol/DEFINITION-OF-DONE.md` in the workflow plugin, and
boundary reviewers receive it with the review packet. Project-specific:

- `bun run check:all` passes on the final head (the repo's 12 gates).
- No migration, wire-type, HTTP-route or CLI-surface change.

## Failure model

Handled conditions:
- FM1. An event payload (any JSON value: string, number, boolean, null,
  array or object, nested to any depth) appended through `EventsRepo.append`
  contains a credential as:
  - a string matching one of the scrubber's `SECRET_PATTERN` shapes,
    including URL userinfo;
  - the value of a key whose lowercased name is in `SECRET_FIELDS` or is
    `x-api-key`, whatever its type, nested values included, except the
    FM2 fields;
  - a substring equal to an env value of this control plane whose name
    matches the scrubber's secret-name rule and whose length is at least 12.
- FM2. A plain object under the `authorization` key: its
  `RunDeliveryAuthorization` fields (`commit`, `branch`, `openPr`,
  `expectedRemoteSha`, `authorizedAt`) holding scalars are kept, strings
  pattern-scrubbed (the `delivery.authorized` record); every other field is
  censored.
- FM3. The stored-row readers named in interview.md Q4.

Outside the model:
- A secret in none of the FM1 forms (a novel shape, not under a
  credential-named key, not in this control plane's env), including one
  placed in an FM2 field, is stored as is; design.md Open risks. An FM1
  shape or env value inside an FM2 field is still redacted.
- Rows stored before the change are not rewritten (interview Q5).
- The runtime handles are not redacted in storage; the public projection
  still hides them.
- Other tables (`runs`, logs) are not changed. The `tool_calls` rollup
  changes only because it is derived from the returned row.

## Acceptance Criteria

- **AC1.** For each FM1 form, a payload appended through `EventsRepo.append`
  is stored, and returned, with the credential replaced by `[redacted]`.
  Reading the row back from the database shows no credential (FM1).
- **AC2.** The stored payload keeps `sandboxId`, `sandboxRunId`,
  `bundlePath` and `salvagePath` values, and a `delivery.authorized`
  payload `{ authorization: {commit, branch, openPr, expectedRemoteSha,
  authorizedAt}, replaces }` is stored unchanged (FM2), when those values
  carry no FM1 credential. AC1 takes precedence: a credential shape inside a
  kept string is still redacted.
- **AC3.** Each stored-row classifier gives the same result on events stored
  through `append` as on the same raw events: the provider-error classifier
  (identical signal), failure-reason inference for the sandbox-error and
  spawn-exec arms, spawn-exec detection, and the runtime terminal detector
  (FM3).
- **AC4.** The public projection's behavior is unchanged: its corpus and
  stream tests pass, and a row inserted raw (as before the change) is still
  scrubbed for an anonymous reader.
- **AC5.** `scrubPersistedPayload` is idempotent and leaves usage,
  provider-error, init and spawn/sandbox error payloads without credentials
  unchanged.
- **AC6.** The required first check is recorded in the PR description: the
  findings of interview.md Q4, including the `delivery.authorized`
  dependency and how the change keeps it.
- **AC7.** After the PR opens, one comment on TrentBrown/warren#8 and one
  on TrentBrown/gatereeve#219 each give the PR URL and the head SHA at the
  time of commenting (2 comments), and the #219 comment states the
  historical-rows caveat for the telemetry harvest.
- **AC8.** The delivered PR targets `main` of TrentBrown/warren, is open, not
  a draft, and not merged.

- **AC9.** (Amendment 1) A bare-origin env value is not redacted in stored
  rows, so a URL on that host keeps its host; a secret-named URL value with
  a path, query or userinfo is still redacted; the public projection still
  redacts the bare origin.

## Rubric

| # | Criterion | Pass | Fail | Evidence |
|---|-----------|------|------|----------|
| R1 | AC1 credentials never stored | A repository test appends a payload carrying 4 distinct secrets: a shaped token, URL userinfo with an unknown-shape secret, an env-only secret (pattern injected) and a value of a credential-named key that is in no known shape and is used nowhere else in the payload. It reads the row back with `listByRun`; neither the returned nor the stored payload contains any of the 4 secrets, and each sits as `[redacted]`. The test fails on the pre-change `events.ts` | Pass condition not met (including a missing test or missing evidence) | `bun test src/db/repos/events.test.ts` output; red run on the old code |
| R2 | AC1 every FM1 value type | Unit tests cover a shaped credential inside an object that is an element of an ordinary array (redacted); under credential-named keys, a string, a number, an array, a boolean and a null (each censored); a mixed-case key (`Authorization`) and a dashed key (`x-api-key`) in a nested header object; an object under a credential-named key (censored whole) and an object under `authorization` carrying an opaque non-FM2 field (censored); and a non-object string payload carrying a shaped credential (redacted) | Pass condition not met | `bun test src/observability/event-scrub.persisted.test.ts` |
| R3 | AC2 handles and audit record | Tests show the 4 handle keys unchanged in storage (and censored by `scrubSecrets`), a stored `delivery.authorized` payload equal to the input, an extra field beside the 5 FM2 fields censored, a non-scalar value (an object) under an FM2 field name censored, and AC1 precedence: an env-only secret and a shaped credential inside kept FM2 strings are redacted | Pass condition not met | Test output |
| R4 | AC3 classifiers | A test stores credential-carrying events and asserts: the provider-error classifier on the stored events returns a signal with httpStatus 401, provider `anthropic`, model `claude-opus-5-5` and a message naming the upstream error type, equal to the raw-event signal; the terminal detector returns `failed` then `succeeded` on the stored rows, equal to the raw events; failure inference returns `sandbox_failed` and `spawn_failed` for the stored sandbox and spawn-exec events and the same values for the same events inserted raw (bypassing `append`) into another run; `detectSpawnExecFailure` returns `true` for both the stored and the raw spawn-exec event | Pass condition not met | `bun test src/runs/reap/stored-event-classification.test.ts` |
| R5 | AC4 projection unchanged | Existing projection corpus and stream tests pass; a raw-inserted row is scrubbed for the anonymous reader and not for the operator | Pass condition not met | `bun test src/server/handlers/runs.events-projection.test.ts` |
| R6 | AC5 idempotence and neutral payloads | Tests: scrubbing a scrubbed payload again (both scrubbers) changes nothing; 6 classifier-relevant payloads without credentials are unchanged | Pass condition not met | Test output |
| R11 | AC1 production env default | A test runs a fresh process whose env holds `CLAUDE_CODE_OAUTH_TOKEN=<secret>`, a URL-named variable whose value carries a credential in its path, and a non-secret-named variable; it appends through `createRepos` (no injected pattern) and finds both secret values `[redacted]` and the non-secret value intact in the stored row; the test fails on the pre-change `events.ts` | Pass condition not met | `bun test src/db/repos/events.env-default.test.ts`; red run on the old code |
| R12 | AC9 bare origins (Amendment 1) | A unit test builds the stored-row pattern from 3 bare-origin values (with and without a port or trailing slash), 3 URL values carrying a path, userinfo or a query, and 1 token value; the 3 bare-origin hosts survive in URLs and the other 4 values are `[redacted]`; `scrubSecrets` with the projection pattern still redacts the bare origin. The R11 subprocess test also sets `GITHUB_SERVER_URL=https://github.com` and finds a PR URL on that host intact. `run.push-rejected.test.ts` passes with `GITHUB_SERVER_URL` set | Pass condition not met | `bun test src/observability/event-scrub.persisted.test.ts src/db/repos/events.env-default.test.ts`; hosted CI `ci` on the head |
| R7 | DoD gates | `bun run check:all` passes on the final head, and every hosted CI check on the PR head has completed successfully | Pass condition not met, including a red, pending or absent CI check | Gate log and CI checks |
| R8 | AC6 first check recorded | The PR description has a section listing the Q4 survey (in-stream classification, reap failure inference, provider-error classification, provider retry, finalize recovery, salvage and finalize, usage/analytics readers) and the `delivery.authorized` dependency with its handling | The section is missing, or omits at least 1 of the 7 listed consumer groups, or omits the `delivery.authorized` dependency or its handling | PR body |
| R9 | AC7 issue comments | 2 comments exist (warren#8, gatereeve#219) with the PR URL and head SHA; the #219 comment names the historical-rows caveat | At least 1 comment missing or incomplete | Comment URLs |
| R10 | AC8 PR state | `gh pr view` shows base `main`, state OPEN, isDraft false, not merged | Pass condition not met | `gh pr view --json baseRefName,state,isDraft,mergedAt` output |

## Changes

Append spec amendments here. Do not remove or weaken original criteria.

### Amendment 1 (2026-12-05): stored-row env rule skips bare origins

Trigger: hosted CI on PR #17; interview Q9, design Amendment 1.

- **FM1 (amended).** The env-value form reads: a substring equal to an env
  value of this control plane whose name matches the scrubber's secret-name
  rule, whose length is at least 12, and which is not a bare origin
  (`scheme://host[:port]` with an optional trailing slash).
- **Outside the model (added).** A credential encoded as a bare origin's
  host (a secret subdomain) in no known shape is stored as is.
- Adds AC9 and rubric row R12 (in the sections above).

### Amendment 1, scope addition (2026-12-05): code-health setup

At Trent's direction (interview Q10), this PR also commits a Habit Hooks
code-health configuration (`.habit-hooks/`, `ruff.toml`) with the ESLint
and comment sensors disabled. It is repository tooling, not feature
behavior, so it adds no acceptance criterion; the code-health gate's own
receipt is its evidence, after Trent approves the config.

