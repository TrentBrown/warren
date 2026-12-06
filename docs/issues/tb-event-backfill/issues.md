# Issues - tb-event-backfill

**Feature:** `tb-event-backfill`
**Spec:** [`spec.md`](spec.md)
**Plan:** [`plan.md`](plan.md)
**Created:** 2026-12-06

Operational task breakdown derived from the plan.

## I-1 - SQLite close completes and open waits (warren#19)

- **Status:** in-review
- **Estimate:** 2h
- **Plan steps:** P1, P2
- **Rubric criteria:** R8, R9, R10
- **Depends on:** none
- **PR:** https://github.com/TrentBrown/warren/pull/20

Finalize tracked statements and close for real in `openSqlite`; set the busy
timeout before the first pragma; unit tests red on the old code; the race
harness and fixture loops.

## I-2 - Credential backfill command (warren#18)

- **Status:** in-review
- **Estimate:** 3h
- **Plan steps:** P3, P4, P5, P6, P7
- **Rubric criteria:** R1, R2, R3, R4, R5, R6, R7, R11, R12, R13, R14, R15
- **Depends on:** I-1
- **PR:** https://github.com/TrentBrown/warren/pull/20

`scrubStoredCredentials`, `warren db scrub-events`, tests, docs, the PR with
the Playpen procedure, and the issue comments.
