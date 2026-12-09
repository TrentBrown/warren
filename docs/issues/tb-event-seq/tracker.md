# Branch Tracker - tb-event-seq

**Spec:** [`spec.md`](spec.md)
**Plan:** [`plan.md`](plan.md)
**Issues:** [`issues.md`](issues.md)
**Created:** 2026-12-08

## Rubric Status

| # | Criterion (short) | Status | Review | Notes |
|---|-------------------|--------|----|-------|
| R1 | Unique allocation, both dialects | IMPLEMENTED | rounds 1-3 | Done; see review log; P1 / I-1 |
| R2 | Visibility in seq order | IMPLEMENTED | rounds 1-3 | Done; see review log; P1 / I-1 |
| R3 | No caller allocation | IMPLEMENTED | rounds 1-3 | Done; see review log; P2 / I-2 |
| R4 | Migration and backfill | IMPLEMENTED | rounds 1-3 | Done; see review log; P1 / I-1 |
| R5 | Bridge resume | IMPLEMENTED | rounds 1-3 | Done; see review log; P3 / I-3 |
| R6 | Run follow stream | IMPLEMENTED | rounds 1-3 | Done; see review log; P4 / I-4 |
| R7 | Plan-run follow stream | IMPLEMENTED | rounds 1-3 | Done; see review log; P5 / I-4 |
| R8 | Lossless since | IMPLEMENTED | rounds 1-3 | Done; see review log; P4 / I-4 |
| R9 | Bare cursor, no bound | IMPLEMENTED | rounds 1-3 | Done; see review log; P6 / I-5 |
| R10 | Interleaved resume test | IMPLEMENTED | rounds 1-3 | Done; see review log; P6 / I-5 |
| R11 | Legacy and transitional cursors | IMPLEMENTED | rounds 1-3 | Done; see review log; P6 / I-5 |
| R12 | Docs and contract | IMPLEMENTED | rounds 1-3 | Done; see review log; P7 / I-6 |
| R13 | DoD gates | IMPLEMENTED | rounds 1-3 | Done; see review log; P8 / I-6 |

## Review Log

Append pull-request review boundary entries here.

- 2026-12-09, feature-final rounds 1–3 (Codex gpt-6-sol and Claude Opus 5.5,
  high):
  - Round 1: no code defect. Fixed R5 (the seedResumeUsage test).
    Evidence findings answered with per-suite CI receipts (S9).
  - Round 2: R8 HTTP since paging test added.
  - Round 3: Claude PASS. Codex holds only R13 (the literal command
    receipts), which are restored in round 4 (S10).

