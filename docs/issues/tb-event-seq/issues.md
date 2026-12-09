# Issues - tb-event-seq

**Feature:** `tb-event-seq`
**Spec:** [`spec.md`](spec.md)
**Plan:** [`plan.md`](plan.md)
**Created:** 2026-12-08

Operational task breakdown derived from the plan. Tracker issue:
TrentBrown/warren#26.

## I-1 - Atomic per-run seq, migration and backfill

- **Status:** in-review
- **Estimate:** 3h
- **Plan steps:** P1
- **Rubric criteria:** R1, R2, R4
- **Depends on:** none
- **PR:** #34

`source_seq` column, a unique index, generated migrations with the
id-order backfill, the per-run in-process append lock, insert-time
allocation with retry, `maxSourceSeqForRun`,
repository and migration tests on both dialects.

## I-2 - Remove caller seq allocation

- **Status:** in-review
- **Estimate:** 2h
- **Plan steps:** P2
- **Rubric criteria:** R3
- **Depends on:** I-1
- **PR:** #34

Drop `sandboxEventSeq` from `AppendEventInput`, delete every
`maxSeqForRun() + 1` append and `createSeqAllocator`, and update the fixtures.

## I-3 - Bridge resumes from the sandbox position

- **Status:** in-review
- **Estimate:** 1h
- **Plan steps:** P3
- **Rubric criteria:** R5
- **Depends on:** I-1
- **PR:** #34

## I-4 - Lossless run and plan-run follow streams

- **Status:** in-review
- **Estimate:** 3h
- **Plan steps:** P4, P5
- **Rubric criteria:** R6, R7, R8
- **Depends on:** I-1
- **PR:** #34

## I-5 - Bare tail cursor, legacy and transitional cursors

- **Status:** in-review
- **Estimate:** 3h
- **Plan steps:** P6
- **Rubric criteria:** R9, R10, R11
- **Depends on:** I-1, I-2
- **PR:** #34

## I-6 - Docs, contract notes, changelog and gates

- **Status:** in-review
- **Estimate:** 1h
- **Plan steps:** P7, P8
- **Rubric criteria:** R12, R13
- **Depends on:** I-1 to I-5
- **PR:** #34
