# Scratchpad - tb-cli-json-output

Decision notes captured during work. Entries answered by the agent under goal
autonomy carry **Answered by:** agent, the options considered and reversibility.

## D1. Bounded resume guarantee: parked, then answered by Trent (2026-12-07)

**Context:** design review 5 (Codex, round 5 of 6, result
`sha256:1ef4af109d82501d13e8e8a74d3d67d5532f618ceb5aaf3eb9beadd50472320a`)
failed the mandate on the documented bound: a row committed after 16 or more
newer seqs were stored would be missed. No CLI-only design removes it: the
server picks `seq` by reading `max(seq)` and inserting later, outside a
transaction (`maxSeqForRun` then `append`, e.g. `src/runs/steer.ts`), and
`GET /runs/:id/events` filters only by `seq`.
**Options:** (a) settle with autonomous judgment and ship the bound;
(b) park behind a draft PR and ask Trent: accept the bound, or authorize a
server change.
**Agent action:** (b). Parked behind draft PR #24 (goal.park) and asked.
**Answer:** "Accept the bound (Recommended)": amend the guarantee to the
documented 16-event bound, finish the CLI-only work and file the server
seq/dedupe defect as a separate issue.
**Answered by:** human
**Recorded:** `run.continue` with that instruction; the goal grant was
re-recorded with the mandate's goal stating the accepted bound.
**Reversibility:** high.

## D2. Paging rule for `tail` drains (implementation)

**Context:** while testing, a page size smaller than the cursor window
stalled paging, because each next page re-reads from the window bound.
**Options:** (a) start each next page at the previous page's highest
`seq - 1` (works at small page sizes, departs from the approved design's
"each next page asks for events after `lower`"); (b) keep the design's rule.
With the real page size (200 rows) against a 17-seq window it only stalls in
the documented case (more rows inside the window than a page), which ends
with an `error` record.
**Answer:** (b). The test uses a realistic ratio (50-row pages, 129 events,
a tie at the page boundary).
**Answered by:** agent
**Reversibility:** high.

## D3. Test file layout (implementation)

**Context:** `src/cli/commands/run.test.ts` crossed the 500-line budget.
**Answer:** shared fixtures moved to `run.test-helpers.ts` (the
`pr.test-helpers.ts` pattern), and the new json tests live beside the
existing suites in dotted files: `run.json.test.ts`, `tail.json.test.ts`,
`serve.json.test.ts` (covers `serve` and `up`), `json-results.test.ts`.
The spec's evidence column names the undotted files; the tracker maps each
rubric row to the file that holds its evidence.
**Answered by:** agent
**Reversibility:** high.

## D4. `CommandEntry.summary` is optional (implementation)

**Context:** `src/cli/reference.ts` adds the `--json` line to each command's
`description` for the generated reference; `warren prime` needs the plain
description. `scripts/generate-cli-reference.test.ts` builds `CommandEntry`
objects by hand, and `scripts/` is outside the mandate's paths.
**Answer:** `summary` (the `--help` description) is an optional field, and
prime falls back to `description`.
**Answered by:** agent
**Reversibility:** high.

## D5. Server defect filed (DoD)

The `seq` collision and follow-stream dedupe defect is TrentBrown/warren#26.
**Answered by:** agent

## D6. SDK `limit` without touching the dups allowlist (implementation)

**Context:** adding the `limit` line inside `streamRunEvents`'
querystring builder broke a clone that `scripts/dups-allowlist.json`
grandfathers on purpose (the SDK and the UI client build `follow`/`since`
the same way, owner decision D2). `check:dups` then fails until the entry
is deleted, and `scripts/` is outside the mandate's paths.
**Options:** (a) delete the allowlist entry; (b) keep the builder
byte-identical and append `limit` with a small `withLimit` helper.
**Answer:** (b).
**Answered by:** agent
**Reversibility:** high.

## D7. Review round 1 fixes (implementation)

- `tail` keeps exit 4 when a read is rejected for the token (codex
  `review-tail-auth-exit`); other read failures stay exit 1.
- Every `tail` error record carries `cursor`: preflight failures (probe,
  empty run id) carry the `--after` value; flag errors carry `null`
  (codex `review-tail-preflight-cursor`).
- Test at the exact 16-seq boundary (emitted) and at 17 (dropped)
  (claude `R6-late-row-16-boundary-untested`).
- Action usage errors keep their old stderr line (`UsageError` has no
  `code`; the record falls back to `usage_error`) (claude
  `usage-error-stderr-prefix`, low).
- Code health: the reader moved to `src/cli/tail-reader.ts`, the
  per-command table to `src/cli/json-contract-table.ts`, the run test
  fixtures to `src/cli/commands/fixtures/run-command.ts`, and exports no
  module uses were made private (claude `code-health-receipt-fail`).
- Not changed: `tail-short-page-after-projection` (low; a public-only token
  and a projected-away internal row inside a full page) and
  `dod-pr-body-unevidenced` (low; the verification check arguments stay
  fixed across rounds per the mandate). Both are left to the follow-up
  defaults.
**Answered by:** agent
**Reversibility:** high.

## D8. Review round 2 fixes (implementation)

- `tail` error records written at the program level now carry `cursor`
  too: commander parse failures and unexpected throws (`reportProgramFailure`)
  and the `--json`/`--output` conflict in the `preAction` hook use the
  `--after` value when it parses as a cursor, else `null` (claude
  `tail-preaction-error-cursor-missing`).
- The guide names `src/cli/json-contract-table.ts` (codex
  `review-guide-module-path`, low).
**Answered by:** agent
**Reversibility:** high.
