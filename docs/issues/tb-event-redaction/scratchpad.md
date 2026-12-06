# Decision Scratchpad - tb-event-redaction

**Branch start:** 2026-12-05

## [1] Update the two tests that pinned an unscrubbed operator stream

[x] **Promote**

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Reversible; test expectations only

**Blast Radius:** src/server/handlers/runs.events-projection.test.ts, src/server/handlers/events-query.test.ts

`runs.events-projection.test.ts` asserted "the operator stream is unscrubbed and complete" and `events-query.test.ts` asserted that the operator payload kept an `sk-ant-` value. Both pinned the behavior warren#8 removes. They now assert that the operator row carries no credential and keeps the runtime handles. A new test inserts a raw row directly, as stored before the change, and shows the public projection still scrubs it for an anonymous reader, while the operator sees it as stored.

**Triggered by:** Focused test run after moving redaction into EventsRepo.append: 2 failures, both on the old contract

**Alternatives considered:**
Keep a raw-storage path for the operator (contradicts warren#8); delete the operator assertions (loses coverage)

## [2] Production-default env pattern proved in a subprocess

[x] **Promote**

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Reversible; test only

**Blast Radius:** src/db/repos/events.env-default.test.ts

`instanceEnvSecretPattern()` memoizes the process env on first use, so an in-process test cannot set the secret first reliably. The test spawns `bun -e` with `CLAUDE_CODE_OAUTH_TOKEN`, a URL-named variable and a non-secret variable in its env, appends through `createRepos`, and reads the stored payload back. It fails on the pre-change `events.ts`.

**Triggered by:** Spec review round 1 F3: the injected-pattern test did not prove the production default

**Alternatives considered:**
Export a cache reset for tests (adds a test-only surface to production code); mutate process.env before import (order-dependent across the suite)

## [3] Raw-event comparison for repos-reading classifiers

[x] **Promote**

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Reversible; test only

**Blast Radius:** src/runs/reap/stored-event-classification.test.ts

Failure inference and spawn-exec detection read rows through `repos`, so the raw comparison inserts the same events unscrubbed into a second run with drizzle directly, as rows were stored before warren#8, and asserts the same result on both runs.

**Triggered by:** Amendment 1 spec review F2

**Alternatives considered:**
Assert only the expected stored value (the reviewer found that insufficient)

## [4] URL-userinfo shape stops at quotes

[x] **Promote**

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Reversible; one character class

**Blast Radius:** src/observability/event-scrub.ts (shared by storage and the projection)

The URL-userinfo alternative of `SECRET_PATTERN` could match across JSON quotes (`"http://host:8080","b":"c@d"`), which broke an embedded upstream JSON body in a stored provider-error message, so the stored-row classifier lost `upstreamBody` that the raw classification kept. Quotes now end the match. Real URL credentials percent-encode quotes, so only false matches narrow; the projection's corpus tests are unchanged and pass. New tests fail on the old pattern.

**Triggered by:** Boundary review round 1, codex/F1 (classification of structured provider diagnostics after redaction)

**Alternatives considered:**
Classify provider errors before storage (the classifier runs at reap, long after append); a persistence-only copy of the pattern (two patterns to keep in step)

## [5] Fix both round-1 low findings in this PR

[x] **Promote**

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Reversible

**Blast Radius:** src/db/repos/events.ts (payloadKeyHistory), src/observability/event-scrub.ts (four shape prefixes)

claude-code/F2: `payloadKeyHistory` compared a raw caller value with stored, now-scrubbed payloads, so the healer's retry bound could under-count a credential-bearing alert fingerprint; it now scrubs the lookup value the same way. claude-code/F1: the `sk-`, `sk-ant-`, `sk_/rk_(live|test)_` and `SG.` shapes could start inside a word (`task-…`, `MSG.…`), and storage makes that false redaction permanent; they now need a non-alphanumeric boundary. Both have tests; the lookup test fails without the fix.

**Triggered by:** Boundary review round 1, claude-code/F1 and F2 (both low)

**Alternatives considered:**
Accept both as low risk under the policy defaults (F2 is a regression this PR introduces in a fail-open retry bound, so fixing it is cheap and safer)

## [6] Round-2 corrections: apostrophes, prefix anchors, bare-origin strictness, raw-row lookups

[x] **Promote**

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Reversible

**Blast Radius:** src/observability/event-scrub.ts, src/db/repos/events.ts, tests

- URL userinfo: only `"` ends the match. RFC 3986 allows a raw apostrophe in userinfo, so excluding it was a regression (codex/F1 round 2).
- The word-boundary anchors on `sk-`, `sk-ant-`, `sk_/rk_` and `SG.` are reverted: they missed keys after an escaped `\n` or `%3D` (claude-code round 2). The false-positive risk (`task-…`) returns to an accepted low, as it was in the projection before.
- Bare origin is strictly `scheme://(dns-host|[ip6])[:port]/?`; `redis://:pw` and `db;password=…` no longer count (claude-code round 2).
- `payloadKeyHistory` matches the raw value as well as the scrubbed one, so heal rows stored before this change still count (codex low, round 2).
- Three repository tests moved to `events.redaction.test.ts` to keep `events.test.ts` under the 500-line budget.

**Triggered by:** Boundary review round 2 (blind initial round after the round-1 UNAVAILABLE)

**Alternatives considered:**
Keep the anchors and accept the false negatives (security first: no)

## [7] The provider-error classifier parses redacted text

[x] **Promote**

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Reversible

**Blast Radius:** src/runs/reap/provider-error.ts (enrichProviderError)

`enrichProviderError` parsed the HTTP status and the upstream JSON body from the raw message and redacted only its output. Stored events are now redacted on append, so a raw-event read and a stored-row read could parse different text: a redacted endpoint URL's port (`:443`) preceding the real status was read as the status from raw text only. The classifier now redacts first, then parses, so both paths parse the same text (the scrub is idempotent) and a secret or redacted port can never be read as the status. Regression test fails without the change.

**Triggered by:** Boundary review round 3, codex/F1 (FM3 ordering dependency)

**Alternatives considered:**
Classify before append and store the verdict (classification runs at reap, long after append); leave raw-first parsing (keeps the divergence)
