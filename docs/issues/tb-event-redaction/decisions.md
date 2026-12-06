# Decisions - tb-event-redaction

Planning decisions are in `interview.md` (Q1-Q8, all answered by the agent
in a goal run). Implementation decisions promoted from `scratchpad.md`:

---

## Update the two tests that pinned an unscrubbed operator stream

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Reversible; test expectations only

**Blast Radius:** src/server/handlers/runs.events-projection.test.ts, src/server/handlers/events-query.test.ts

Both tests asserted that the operator stream returned stored credentials raw, the behavior warren#8 removes. They now assert that the operator row carries no credential and keeps the runtime handles, and a new test shows the public projection still scrubs a row stored raw before the change.

**Triggered by:** Focused test run after moving redaction into EventsRepo.append

**Alternatives considered:**
Keep a raw-storage path for the operator; delete the operator assertions

**Promoted:** 2026-12-05.

---

## Production-default env pattern proved in a subprocess

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Reversible; test only

**Blast Radius:** src/db/repos/events.env-default.test.ts

The env matcher memoizes the process env, so the production default is tested in a fresh `bun -e` process whose env holds the secrets from the start.

**Triggered by:** Spec review round 1 F3

**Alternatives considered:**
A test-only cache reset export; mutating process.env before import

**Promoted:** 2026-12-05.

---

## Raw-event comparison for repos-reading classifiers

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Reversible; test only

**Blast Radius:** src/runs/reap/stored-event-classification.test.ts

Failure inference and spawn-exec detection are compared against the same events inserted raw into a second run.

**Triggered by:** Amendment 1 spec review F2

**Alternatives considered:**
Assert only the expected stored value

**Promoted:** 2026-12-05.

