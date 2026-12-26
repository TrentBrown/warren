# Decisions - tb-event-seq

**Feature start:** 2026-12-08

Permanent record of decisions promoted from `scratchpad.md`.

The design decisions D1 to D14 and amendments A1 to A4 are in
`interview.md` and `design.md`.

## Human decisions

- **2026-12-08, design review round 6:** Trent chose "Continue
  (Recommended)", relayed by the manager thread. `review-rounds continue`
  for `planning:design` and `run.continue` were recorded, and the run left
  its park.

## Promoted agent decisions

- **S1 (A1):** Appends to one run are serialized in-process. The unique
  index plus `ON CONFLICT DO NOTHING` and an 8-attempt retry cover other
  processes.
- **S2 (A2):** The backfill renumbers each run in id (insertion) order with
  a running maximum. A Postgres residual is recorded for historical commit
  inversions.
- **S3 (superseded by S11):** `tail` records originally echoed a valid
  `--after` value as given until the first event was emitted.
- **S11 (2026-12-09):** If `tail` accepts an `--after` cursor and emits
  no events, its JSON result or error record carries the normalized cursor.
  Program-level errors also use the normalized cursor when `--after` parses.
  For example, `5:9` becomes `0~9` without changing the resume position
  (see [scratchpad S11](scratchpad.md) and [spec AC9](spec.md)).
- **S5:** The round-5 spec review's two medium wording findings stay as
  recorded. The implementation meets the stronger reading.
- **Contract change:** the `tail`, `run` and `plan run` cursor is a bare
  `<seq>` with no bound. Legacy cursors still parse, and use a transitional
  `<seq>~<ids>` form while their ids remain ahead (interview D8, D9).
