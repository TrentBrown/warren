# Decision Scratchpad - tb-coordinator-identity

**Feature start:** 2026-12-07

Working record of decisions made during this feature's lifetime. Append entries
across delivery branches and sessions. Triage at each PR boundary; promoted
entries are appended to `decisions.md`.

Each entry records **Answered by:** `human | agent`. Agent entries also record
their alternatives and **Reversibility:**; goal runs publish them on the PR.

Planning decisions D1-D14 are in `interview.md`.

## S1. Round-5 spec findings carried into implementation

**Question:** The spec review's round 5 left two medium findings (R10 does
not check the summary in the warren#23 comment; R11 does not check the
`code` and `message` fields of `--json` error records). Edit the spec (round
6 hands back) or carry them?

**Options:** (a) edit the spec and start round 6, which hands back to the
human; (b) leave the spec as authorized and meet both in implementation.

**Answer:** (b). Round-policy/1 treats them as non-blocking at round 5, and
AC9 and AC10 already require the behavior. The #23 comment will carry a
summary, and the R11 tests will assert `error.code` and `error.message`.

**Answered by:** agent
**Reversibility:** a later amendment can tighten R10 and R11.

## S2. Coordinator wire names are imported directly, not re-exported from `wire.ts`

**Question:** Re-exporting `src/core/wire-coordinator.ts` from `src/core/wire.ts`
pulls it into the UI build, which requires adding it to
`src/ui/tsconfig.app.json`. That file is governed code-health configuration:
changing it makes the code-health gate UNAVAILABLE until a human approves,
and goal autonomy cannot record that approval. How should the wire names
be exposed?

**Options:** (a) keep the re-export and park for a human code-health config
approval; (b) import `wire-coordinator.ts` directly from server, SDK and
CLI code and leave `wire.ts` and the UI config untouched; (c) inline the
names into `wire.ts` (frozen at its 606-line budget).

**Answer:** (b). The browser UI has no coordinator surface. The names are
interfaces and limits, not enum vocabulary that `check:wire-types` guards.
One definition remains (`src/core/wire-coordinator.ts`), and the SDK
re-exports it.

**Answered by:** agent
**Reversibility:** add the re-export, the UI include and a `coordinator`
stem in `check:wire-types` together, with a human config approval, when the UI
needs the names.

## S3. Generated docs keep the handler-map member in operation IDs

**Question:** The route-table budget forced one-line entries that use a
handler map (`coord.create`). The doc generators read only the identifier
before the dot, so all four routes would share `operationId: coord`. The
questions routes on `main` already share `operationId: questions`. Fix the
generator, or spend lines on named imports?

**Options:** (a) named handler imports, which would push `route-table.ts`
past its 500-line budget; (b) capture `map.member` in
`scripts/generate-docs.ts`, so every `operationId` is unique. That also
changes the six questions operation IDs (`questions.list`, ...).

**Answer:** (b). Duplicate `operationId` values are invalid OpenAPI. The fix
is one regex and a test, and `scripts/openapi-coordinators.test.ts` asserts
uniqueness across the whole spec.

**Answered by:** agent
**Reversibility:** revert the regex and regenerate.

## S4. Park on #22: wait, then finish

**Question:** PR #25 was parked because #22's `--json` contract was not
on `main`. Wait for #22, or finish without it?

**Answer:** "Wait for #22 (Recommended)". #22 merged as `58477edb`
(PR #24). The run then rebased, added the `JSON_CONTRACT` entries and the
`--json` tests, and moved its usage errors to #22's `usageFailure`.

**Answered by:** human
