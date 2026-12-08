# Decision Scratchpad - tb-coordinator-attention

**Feature start:** 2026-12-07

Working record of decisions made during this feature's lifetime. Append entries
across delivery branches and sessions. Triage at each PR boundary; promoted
entries are appended to `decisions.md`.

Each entry records **Answered by:** `human | agent`. Agent entries also record
their alternatives and **Reversibility:**; goal runs publish them on the PR.

Planning decisions D1-D11 are in `interview.md`.

## S1. Transcript events are progress, not a wake (spec review round 2 settled by judgment)

**Question:** Spec review round 2 read the goal's "returns on any change to a
child run" as "returns on every new run event", including transcript lines.
Design review round 4 and spec review round 1 had accepted the rule that only
summary, attention, open-question and lifecycle-notice changes wake
`wait --parent`. Change the rule, or keep it?

**Options:** (a) wake on every event; (b) keep the rule and settle the
finding with an autonomous judgment that cites the mandate's own wording
(progress vs change) and issue #27 ("changes state or gains an open
question"; "each return is either a real event or the backstop firing").

**Answer:** (b), recorded in the `authorize-implementation` decision with a
mandate rebuttal. Waking on transcript lines would return within one poll
whenever any worker runs.

**Answered by:** agent
**Reversibility:** one predicate (`EventsRepo.countNotices`) and its tests;
Trent can ask for (a).

## S2. Exit 0 on a `wait --parent` timeout

**Question:** `wait <run-id>` turns a timeout into exit 1 with a
`wait_timeout` error. What does `wait --parent` do?

**Options:** (a) the same error; (b) a `result` with `timedOut: true` and the
cursor, exit 0.

**Answer:** (b) (interview D7). The coordinator loop treats a timeout as the
backstop firing, and the cursor must come back either way; an error record
would carry no worker-list body.

**Answered by:** agent
**Reversibility:** an exit-code change on one path.

## S3. `wait <run-id> --timeout` also accepts durations

**Question:** The `--timeout` flag is shared by both forms of `wait`. Keep
seconds-only for the run form?

**Options:** (a) seconds only for `<run-id>`; (b) one grammar for both: bare
seconds (unchanged behavior) or a duration.

**Answer:** (b). Bare seconds still mean seconds, so existing callers are
unaffected; a single grammar avoids a flag whose meaning depends on the
argument. Every value `Number()` read as positive seconds before (`1e3`,
`.5`) still parses the same way (boundary review round 1, claude F3).

**Answered by:** agent
**Reversibility:** a parser change.

## S4. Route-table note within the 500-line budget

**Question:** `src/server/handlers/route-table.ts` sits at its 500-line limit,
and the HTTP reference row for `GET /coordinators/:id/runs` needs a note
(spec R6), which costs a line.

**Options:** (a) raise the file's size budget (the ratchet forbids it);
(b) move code out of the file (touches lines #28 may also edit); (c) drop
the redundant comment above the `api-paths.ts` re-export, whose export
statement already says the same thing.

**Answer:** (c).

**Answered by:** agent
**Reversibility:** a one-line comment.

## S5. `attention` config lives in its own module

**Question:** `src/warren-config/schema.ts` has one line of headroom.

**Options:** (a) put the schema in `resources-config.ts` beside
`admission`; (b) a new `attention-config.ts`, as design.md says, importing it
in one line and merging the two-line `resources-config.ts` re-export comment
into one line.

**Answer:** (b).

**Answered by:** agent
**Reversibility:** a file move.

## S6. The Postgres lane runs against a local Postgres 16, not Docker

**Question:** `bun run test:pg` needs Docker, and Docker Desktop on this host
is waiting on a privileged-helper approval that only a human can give (goal
runs exclude system approval prompts).

**Options:** (a) park for the human to approve Docker; (b) run the same
command `test:pg` runs (`bun test` with `WARREN_TEST_DIALECT=postgres` and
`WARREN_TEST_PG_URL`) against a Postgres 16 started from the
`@embedded-postgres/darwin-arm64` 16.x binaries, and keep hosted
`ci-postgres` (same env contract, postgres:16 service) as the second proof.

**Answer:** (b). The full suite passed on Postgres 16: 8763 pass, 0 fail.

**Answered by:** agent
**Reversibility:** rerun `bun run test:pg` once Docker is available.
