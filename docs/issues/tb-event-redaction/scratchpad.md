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
