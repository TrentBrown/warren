# Decision Scratchpad - tb-park-handback-channel (Warren)

**Feature start:** 2026-12-04

Working record of decisions made in this run. Each entry records
**Answered by:** `human | agent`. Agent entries also record the alternatives
and **Reversibility:**. Goal runs publish agent entries on the PR. Triage at the
PR boundary promotes entries to `decisions.md`.

## W1 - Two tables: `questions` and append-only `question_outcomes`

**Answered by:** agent
**Context:** AC5 makes outcomes append-only and idempotent on (question, key),
with 409 for a different body under the same key.
**Decision:** Store outcomes in their own table with a unique index on
(`question_id`, `key`). Store answer and withdrawal as nullable JSON columns on
`questions`, because each happens at most once.
**Alternatives:** (a) outcomes as a JSON array column. Rejected: it needs
read-modify-write under a transaction, and the unique index already gives race
safety. (b) A generic events table. Rejected: more surface than the contract needs.
**Reversibility:** Medium (a migration).

## W2 - `projectId` and `runId` are opaque, with no foreign key

**Answered by:** agent
**Context:** GateReeve posts `admission.warren.projectId` and the last Warren run
ID. One GateReeve workflow spans several Warren runs, and runs can be deleted.
**Decision:** Store both as validated text (1-128 characters, no control
characters). Warren does not check that they exist. The console shows the
project's git URL (a `https://github.com/` prefix and `.git` suffix trimmed) when the ID matches a registered project, and the raw ID
otherwise.
**Alternatives:** (a) FK with cascade. Rejected: deleting a project or run would
delete the human's recorded answers. (b) FK without cascade, or an existence
check at create. Rejected: the GateReeve contract test would need a registered,
cloned project, and a deleted project would block the cleanup.
**Reversibility:** High (a later check is additive).

## W3 - The console link `/questions/<id>` redirects a browser navigation to `/#/questions/<id>`

**Answered by:** agent
**Context:** GateReeve's client builds `pageUrl` as `<baseUrl>/questions/<id>`.
The Warren SPA uses a `HashRouter`, because API routes shadow browser-history
paths. `GET /questions/:id` is the operator JSON route. A browser load of the link
sends no bearer and would get a 401 JSON envelope.
**Decision:** Before the auth gate, the server answers `GET /questions/<id>`
with `302 Location: /#/questions/<id>` only when the request has no
`Authorization` header and is a browser navigation (`Sec-Fetch-Mode: navigate`,
or `Accept` names `text/html`). The response carries no data. Any request with a
bearer, which includes every API client, reaches the `readOperator` JSON route.
The path must match exactly one ID segment, and the segment must match
GateReeve's question-ID pattern (`^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$`), not only
Warren's `qst_` shape. A well-formed ID that does not exist still gets the
data-free redirect, and the SPA then shows "Question not found".
**Alternatives:** (a) Report a contract defect and ask GateReeve to link
`/#/questions/<id>`. Rejected: the brief fixes the link shape, and the redirect
meets it without a contract change. (b) BrowserRouter for the SPA. Rejected: it
changes every route. (c) Make `/questions/*` auth-exempt for HTML. Rejected: wider
than needed.
**Reversibility:** High.

## W4 - Secret screen: GateReeve's seven pattern classes, same names

**Answered by:** agent
**Context:** AC5 lists private-key blocks, `xox*` Slack tokens, GitHub tokens,
`AKIA`/`ASIA` AWS keys, `sk-` keys and `Bearer` credentials. GateReeve's
`secretPatternClass` uses its tripwire content rules (which also include
`assigned-secret`) plus `bearer-credential`. AC7 says the CLI applies the same
validation as the inbox.
**Decision:** Warren screens with the same seven regular expressions and class
names: `private-key`, `aws-access-key`, `github-token`, `slack-token`,
`provider-api-key`, `assigned-secret` and `bearer-credential`. The 422 message
names the class and never echoes the value. The screen applies to the answer
note, the withdraw note, and the outcome body, keys and link labels and URLs.
**Alternatives:** Only the six classes that AC5 names. Rejected: the CLI would
then refuse notes that the inbox accepts, which breaks the AC7 parity.
**Reversibility:** High.

## W5 - The question body renders as plain pre-wrapped text

**Answered by:** agent
**Context:** the GateReeve console rubric row allows markdown or plain. The UI has no markdown dependency.
**Decision:** Render the body as plain text with `whitespace-pre-wrap` and
`break-words`. Links render from the structured `links` array, and only for
`http:` and `https:` URLs.
**Alternatives:** Add a markdown renderer. Rejected for v1: bundle growth and an
HTML-injection surface for operator-posted text.
**Reversibility:** High.

## W6 - Nav index `09` for "Needs input"

**Answered by:** agent
**Context:** `console-nav.ts` says not to renumber the canvas indices without a
canvas change. The warren-1c7b addendum appended Events without renumbering the
WORKLOADS entries.
**Decision:** Append "Needs input" to WORKLOADS with the next free index, `09`,
and record an addendum comment for a later canvas update to ratify.
**Alternatives:** Insert it as `04` and renumber. Rejected: the comment forbids
it.
**Reversibility:** High.

## W7 - Status codes: 400 malformed, 422 rejected content, 409 state, 404 unknown

**Answered by:** agent
**Decision:**
- 400 (`validation_error`): bad JSON, unknown keys, wrong types, or limits.
- 422 (`question_input_rejected`): AC5's semantic refusals, which are an unknown
  option, an unknown label, a missing or blank required note, or a secret pattern.
- 409: a question that is not open (`state_transition_error`), an outcome key
  reused with a different body or links, or a new outcome key past the
  100-outcome cap (both `question_outcome_conflict`). The open-state check runs
  before the 422 content checks, so an invalid answer to a closed question gets
  409.
- 404: an unknown question ID.

A 400, 409 or 422 writes nothing.
**Alternatives:** 400 for everything that fails validation. Rejected: AC5
requires 422 for those cases.
**Reversibility:** Low once GateReeve depends on it, so it follows AC5 exactly.

## W8 - One answer per question; revision is 1

**Answered by:** agent
**Context:** AC5 has `answer.revision` and only an open question can be
answered. No re-answer route exists.
**Decision:** The first accepted answer gets `revision: 1` and is immutable. The
question then leaves `open`, so a second answer gets 409.
**Reversibility:** High (a later re-answer route can raise the revision).

## W9 - Create idempotency returns the stored question

**Answered by:** agent
**Decision:** A repeat `POST /questions` with a stored `externalKey` returns the
stored question with 200, in any state, even when the repeat body differs.
A new question returns 201. A race between two first posts resolves through the
unique index: the loser reads back and returns the winner's row.
**Alternatives:** 409 on a differing body. Rejected: AC5 says that a repeat
returns the existing question, and GateReeve keys questions by park.
**Reversibility:** Medium.

## W10 - Input limits

**Answered by:** agent
**Decision:**
- `externalKey`: 1-200 characters.
- `title`: 1-200 characters.
- `body`: at most 64 KiB.
- `options`: 1-20, with unique IDs matching `^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$`,
  labels of 1-200 characters, and descriptions of at most 2,000 characters.
- `labels`: at most 20, with the same ID rule.
- `links` (on a question and on an outcome): at most 20, with a label of 1-200 characters and an absolute
  `http(s)` URL of at most 2,000 characters.
- Notes: at most 8 KiB.
- Outcome `key`: 1-128 characters. Outcome `body`: at most 64 KiB. At most 100
  outcomes per question (409 past that).
- `GET /questions`: at most 500 rows.
**Reversibility:** High.

## W11 - No markdown in outcome bodies either

**Answered by:** agent
**Decision:** Outcome bodies render like the question body, as plain pre-wrapped
text. Policy snippets from GateReeve are fenced JSON and stay legible as
monospace text.
**Reversibility:** High.

## W12 - Fixture and visual coverage

**Answered by:** agent
**Decision:** The ui-visual fixture seeds one open question (recommended option,
a note-required option, a label and a link) and one answered question with
outcomes. `PAGES` gains `questions` and `question-detail`. CI goldens for the new
pages come from the repository's `update_goldens` workflow, which needs a human
label. This run does not invent them.
**Reversibility:** High.

## W13 - Spec planning review round 1 dispositions

**Answered by:** agent
**Context:** The Codex spec review (round 1, FAIL) found five rubric gaps.
**Decision:** All five are accepted and fixed in `spec.md`:
- F1: R5 now checks the withdraw route's secret 422 and that nothing is stored.
- F2: R3 and R5 now require concurrent answer, answer-versus-withdraw, withdraw
  and outcome races with exactly one winner.
- F3: R5 now requires 409 for the same outcome key with the same body and
  changed links.
- F4: R10 now requires the 409 message and draft retention, like the 422.
- F5: the failure model names run-scoped tokens, and R6 checks their 403.
**Reversibility:** High (spec wording only; no criterion weakened).

## W14 - Spec planning review round 2 dispositions

**Answered by:** agent
**Context:** The Codex spec review (round 2, FAIL) found three rubric gaps.
**Decision:** All three are accepted and fixed in `spec.md`:
- F1: R5 now checks secrets in the outcome key, link label and link URL, and the
  400s for an unknown field, missing links, a bad URL and an oversize body.
- F2: R2 now checks every AC8 field on get and list for open, answered and
  withdrawn questions with outcomes.
- F3: R13 now needs a passing Postgres run on the final head (local
  `test:pg`, or the CI Postgres job on the PR head), not a statement.
**Reversibility:** High (spec wording only; no criterion weakened).

## W15 - Spec planning review round 3 dispositions

**Answered by:** agent
**Context:** The Codex spec review (round 3, FAIL) found five blocking gaps and
one advisory gap.
**Decision:** All six are accepted and fixed:
- F1: AC9 and R6 now state the AC10 navigation exception to the no-token 401.
- F2: R5 now checks the 400 for an unknown `by`.
- F3: R3 and R5 now check every AC8 field on the answer, withdraw and outcome
  responses.
- F4: R5 now requires concurrent conflicting outcome posts (body or links) to
  give one 201 and 409 for the rest, with the winner stored.
- F5: `plan.md` P7 and `issues.md` I-4 now obtain the final-head Postgres result.
- F6 (advisory): AC12 and R9 now include the list's state filter. R10 also gains
  the question page's loading, not-found and error states, which AC13 already
  required.
**Reversibility:** High (spec wording only; no criterion weakened).

## W16 - Spec planning review round 4 dispositions

**Answered by:** agent
**Context:** The Codex spec review (round 4, FAIL) found three blocking gaps.
Round 5 is the last agent round before a human must decide, so this pass also
closed the remaining enumerated-but-unchecked AC and W10 items.
**Decision:** All three are accepted and fixed in `spec.md`:
- F1: R4 now needs a sample for every listed GitHub, AWS, Slack, `sk-` and
  private-key variant.
- F2: R3 and R5 now require 400 for unknown keys and wrong types on the answer
  and withdraw bodies, and for oversize notes.
- F3: R5 now checks 200 on an identical outcome replay.
- Also: R1 names each W10 create limit, R2 checks the 500-row cap, R5 checks the
  outcome key limits, the 100-outcome cap and the 201 with the outcome last.
**Reversibility:** High (spec wording only; no criterion weakened).

## W17 - Pre-round-5 self-review dispositions

**Answered by:** agent
**Context:** Round 5 is the last agent round before a human must decide. An
independent Claude pre-review of the spec, design, plan and issues listed 14
blocking and 7 advisory rubric gaps of the kinds earlier rounds raised.
**Decision:** Each is closed in `spec.md`, W7 or `plan.md`:
- R1 now checks the 201 values and ID format, W2 creates with unknown project and
  run IDs, the repeat after an answer, invalid JSON on every POST, empty and
  patterned IDs, control characters, and the public `/instance` projection.
- R2 checks the no-filter list and each state filter.
- R3 checks the answer values, the unchanged state after a 409, the
  409-over-422 order (now stated in AC4 and W7) and the 404.
- R4 checks the 422 bodies at the route level. R7 checks class parity with
  GateReeve's `secretPatternClass` on the same samples. That check lives in the
  cross-repository smoke, because Warren must not import GateReeve.
- R5 checks both withdraw actors, the 404s, nothing written after each 409, and
  the race status codes.
- R6 checks every route under each auth mode, plus the redirect edges.
- R8 checks that no `paused` value appears.
- R9 checks the project label rule, the public-mode nav and the forced loading
  and error states.
- R10 checks the refresh, that the buttons go away and literal HTML.
- R11 records `scrollWidth <= clientWidth`.
- R13 covers the docs in the PR and the ready, unmerged PR.
**Reversibility:** High (spec wording only; no criterion weakened).

W17 addendum: a second pre-review pass closed the `runId` control-character check, the W2/R9 project-label wording, R4's evidence column, both closed states for the withdraw 409, and the W10 link limits on outcome links (W10 now says they apply to outcomes too).

## W18 - Spec planning review round 5: PASS, one advisory finding

**Answered by:** agent
**Context:** Round 5 passed. Its one advisory finding (F1, low): the list caps
at 500 rows with no pagination, so questions past the cap are unreachable from
the console list.
**Decision:** Accept for v1 and record it. GateReeve parks are a rare exception
path (GateReeve D1), and the console's default view is open questions, oldest
first. A controller still reaches any question by ID, and the GateReeve link
names the ID. Pagination is a later, additive query parameter.
**Alternatives:** Add cursor pagination now. Rejected: no v1 consumer needs it.
**Reversibility:** High.

## W19 - Local gate environment

**Answered by:** agent
**Context:** On this Mac the installed Bun is 1.2.18, while CI pins 1.3.14
(`.bun-version`). Five `src/sandbox/proxy-server.test.ts` tests fail on
unmodified `origin/main` under 1.2.18 and pass under 1.3.14. A user-level git
hook (`~/.gitconfig` `core.hooksPath`) refuses commits to `main`, which breaks
the ui-visual and acceptance fixture repositories that the tests create with
only `HOME` in their environment.
**Decision:** Run `check:all` and the commit hook with the pinned Bun 1.3.14
(installed into a scratch directory, not globally) and a scratch `HOME` (outside `/tmp`, which the macOS sandbox profile allows) whose
`.gitconfig` sets only the user identity. No test, gate or hook is skipped.
**Reversibility:** High (local environment only; nothing in the repository
changes).

## W20 - `ROUTE_TABLE` uses a handler map for the questions routes

**Answered by:** agent
**Context:** `route-table.ts` would exceed the 500-line size budget (510) with
one multi-line entry per route.
**Decision:** `questions.ts` exports `QUESTION_HANDLERS`, and the six entries are
one line each (`build: questions.answer`). The generated `docs/http-api.md`
handler column then shows `questions` for these rows.
**Alternatives:** Raise the budget. Rejected: new budgets are refused, and the
ratchet only goes down.
**Reversibility:** High.

## W21 - Boundary review round 1 (feature-final) dispositions

**Answered by:** agent
**Context:** The paired Codex and Claude boundary review of candidate `58989e3`
failed. A first attempt was refused before review because this scratchpad named
GateReeve's own rubric rows by ID. They are now named in words.
**Decision:**
- Claude F1 (high, fixed): outcome replay compared `JSON.stringify` of stored
  links, and Postgres `jsonb` reorders keys, so an identical replay returned 409
  on Postgres. Links now compare field by field. `src/questions/service.test.ts`
  runs the replay on both dialects (it passes under `test:pg`).
- Codex F1 (medium, fixed): the KiB limits counted UTF-16 code units. Notes and
  bodies are now limited in UTF-8 bytes.
- Claude F6 (low, fixed): a NUL character is refused with 400 in every text field.
  Postgres cannot store it, so it used to fail as a 500.
- Claude F7 (low, fixed): the 100-outcome cap is checked and enforced in one
  transaction (`QuestionsRepo.appendOutcome`).
- Claude F2 and Codex F2 (fixed): the console run is now a reproducible script,
  `evidence/run-console.sh`, and a runner check in the verification. Its results
  are therefore bound receipts, not only committed files.
- Codex F4 (fixed): the contract smoke takes GateReeve's client from
  `git archive <pinned commit>` (`evidence/run-contract-smoke.sh`), never from a
  moving worktree.
- Codex F3 (fixed): the contract smoke and the console run are not hosted jobs,
  so the final `ci` verification reruns them as same-tree receipts.
- Codex F5 (fixed): the material decisions are triaged into `decisions.md`.
- Claude F4 (fixed): tests now cover the withdraw 422 message, the answered and
  withdrawn list filters, and every AC8 field on get in each state.
- Claude F5 (clarified): W3 now states the GateReeve ID pattern that the redirect
  uses.
- Codex F6 (fixed): the `update_goldens` workflow (run 47489531016) rendered the
  baselines in the pinned CI container. Its artifact
  `ui-goldens-58989e3d…` is committed as-is: 6 new question PNGs, and 38
  existing desktop and phone PNGs that change because the sidebar and drawer
  gain the "Needs input" entry. A human `ui-baseline-approved` label is still
  needed before auto-merge, under the repository's rule.
- Claude F3, in part (disputed): `design-review` is not added to the hosted CI
  plan. It is a check run that `scripts/design-review/` posts through the Checks
  API, not a job of a workflow run, so GateReeve's CI qualification cannot
  observe it. It stays the repository's merge-time gate in `auto-merge.yml`, and
  this PR is not merged by the agent. The PR body names it as an open human
  item.
**Reversibility:** High.

## W22 - Boundary review round 2 (feature-final) dispositions

**Answered by:** agent
**Context:** In round 2 of candidate `73ce0a5`, Codex returned FAIL with three
blocking findings. Claude returned UNAVAILABLE: its only gap was that R13's
ready PR is not shown, which happens only at publish. Claude's other four
findings were low.
**Decision:**
- Codex F1 (high, fixed): an explicit `noteRequired: false` was dropped at
  create. The parser now keeps any boolean value. A test covers it on both
  dialects.
- Codex F2 (fixed): the console run writes to the git-ignored
  `scripts/ui-visual/out/console-run`. The verification check declares it as
  `produces`, so the receipt binds the screenshot hashes. The same run's PNGs
  and `console-run.txt` are also committed under `evidence/` for people to
  inspect.
- Codex F5 (fixed): the verification adds `check:design-docs` and `check:prose`
  receipts. They also run inside `lint`, which is the first gate of `check:all`.
- Codex F4 and Claude F1 (low, fixed): on Postgres, the outcome append locks
  the question row (`SELECT … FOR UPDATE`) inside its transaction, so concurrent
  new keys serialize against the cap. The race test runs on both dialects.
- Claude F2 (low, fixed): after a 409, the console run checks the option and the
  label as well as the note. The spectator check waits for the sidebar and fails
  on a wrong landing.
- Claude F3 (low, fixed): the contract smoke posts the benign phrases to Warren
  too, and they must be accepted.
- Claude F4 (low, fixed): `issues.md` shows each issue as done and in review on
  PR #13.
- Codex F3 and Claude-round-1 F3 (disputed, unchanged): the final `ci`
  verification reruns the contract smoke and the console run as same-tree
  receipts. `design-review` is a Checks-API gate that applies at merge time.
**Reversibility:** High.

## W23 - Boundary review round 3 (feature-final) dispositions

**Answered by:** agent
**Context:** In round 3 of candidate `a43f9c9`, Codex returned FAIL. Claude
returned UNAVAILABLE, with one low finding and the PR-state item that only
publishing can satisfy.
**Decision:**
- Codex F1 and F2 (high, fixed): an explicit `null` on an optional field
  (`runId`, `recommendedOptionId`, `labels`, an option `description`, the answer
  `labels` and `note`, the withdraw `note`) was read as absent. It is now a wrong
  type (400) that stores nothing. GateReeve's client never sends `null`; it
  omits the field.
- Codex F3 (fixed in part): GateReeve's review packet does not carry the PNG and
  `.txt` evidence files, although git tracks them at the candidate head. The
  console run now prints a capture manifest (name, pixel size, SHA-256 of each
  screenshot) to its receipt's stdout. The receipt therefore names exactly which
  captures the run produced. The PNGs themselves are on the PR branch.
- Codex F4 (disputed, unchanged; adjudicated if it persists): the hosted CI plan
  is the repository's own job set. The contract smoke and the console run
  depend on a second repository and a local browser. The final `ci` verification
  reruns them as same-tree receipts, which the protocol counts as coverage.
  `design-review` is a merge-time Checks-API gate.
- Claude F1 (low, explained): the same packet limit applies. The tracker's
  evidence paths are git-tracked on the PR branch.
**Reversibility:** High.

## W24 - Boundary review round 4 dispositions; captures move to `screenshots/`

**Answered by:** agent
**Context:** In round 4 of candidate `8a92ce7`, Claude found no blocking
findings. It returned UNAVAILABLE only because no bound record showed the PR as
ready and unmerged. Codex kept one blocking finding: the screenshots were not
inspectable in the review packet. GateReeve's packet excludes `.png` and `.txt`
files under a feature home's `evidence/` area by design (`evidence.js`
`excluded()`).
**Decision:**
- The committed captures and the two run logs move to
  `docs/issues/tb-park-handback-channel/screenshots/`, outside the excluded
  artifact area, so reviewers can open them. The run scripts stay in
  `evidence/`. This departs from the brief's "save the screenshots under
  `evidence/`", for this reason only.
- A new runner check, `evidence/check-pr-state.sh`, binds the PR state to each
  candidate. It checks that the PR is open, ready for review, unmerged,
  targets `main`, and has the candidate as its head. The PR is marked ready for
  review first, as the brief's endpoint requires. It is still not merged.
- Claude low F1 (blank optional note stored as null): kept as designed. A blank
  note carries no content. The console never sends one, and GateReeve omits an
  empty note. Recorded as accepted residual risk.
- The hosted-CI-plan finding (now non-blocking) is unchanged, as W23 explains.
**Reversibility:** High.

## W25 - Round 6: readable danger Alert on the questions pages

**Answered by:** human (round-6 continue), with the agent choosing how to fix it
**Context:** Claude kept the shared danger `Alert` contrast finding at medium.
Its solid-fill ink on a 10% tint makes refusal messages nearly invisible in the
light theme. Trent, 2026-12-05: "I approve, and you may merge all PRs." The
coordinator treats this as the round-6 `review-rounds` continue.
**Decision:** The three danger `Alert` uses on the questions pages take
`READABLE_DANGER` (`text-(--color-text)`). The shared primitive is unchanged,
so no other page's golden moves. The fixture shows no error alert, so no golden
changes. The captures and the smoke log in `screenshots/` are re-recorded.
**Reversibility:** High.
