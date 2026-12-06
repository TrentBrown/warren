# Issues - tb-park-handback-channel (Warren questions inbox)

**Feature:** `tb-park-handback-channel`
**Spec:** [`spec.md`](spec.md)
**Plan:** [`plan.md`](plan.md)
**Created:** 2026-12-04

Operational task breakdown derived from the plan. Upstream: GateReeve #224.
All issues ship in one FEATURE PR.

## I-1 - Vocabulary, storage and repository

- **Status:** done (in review)
- **Estimate:** 0.5 day
- **Plan steps:** P1, P2
- **Rubric criteria:** R8
- **Depends on:** none
- **PR:** TrentBrown/warren#13

Add the wire vocabulary, both dialect tables, generated migrations with RLS, the
drift entries and `QuestionsRepo` with real-SQLite tests.

## I-2 - Domain rules and HTTP routes

- **Status:** done (in review)
- **Estimate:** 1 day
- **Plan steps:** P3, P4
- **Rubric criteria:** R1, R2, R3, R4, R5, R6, R7
- **Depends on:** I-1
- **PR:** TrentBrown/warren#13

Add `src/questions/` (parsing, secret screen, service, errors), the six routes,
the capability flag, the navigation redirect and the regenerated API docs.

## I-3 - Console pages

- **Status:** done (in review)
- **Estimate:** 1 day
- **Plan steps:** P5
- **Rubric criteria:** R9, R10, R11
- **Depends on:** I-2
- **PR:** TrentBrown/warren#13

Add the client API, the nav entry, the list and question pages, the `Textarea`
primitive, the visual manifest entries and the fixture question.

## I-4 - Docs and proof

- **Status:** done (in review)
- **Estimate:** 0.5 day
- **Plan steps:** P6, P7
- **Rubric criteria:** R7, R10, R11, R12, R13
- **Depends on:** I-3
- **PR:** TrentBrown/warren#13

Add the design record and the PHILOSOPHY amendment. On the final head, run
`check:all` and `bun run test:pg` (or record the passing CI Postgres job on the PR
head), the GateReeve client smoke with the secret-class parity check, and the console
run and screenshots (operator and public-mode boots, forced loading and error states,
and a recorded `scrollWidth` check per width and theme).
