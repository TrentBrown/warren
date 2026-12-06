# Decisions - tb-park-handback-channel (Warren)

**Feature start:** 2026-12-04

Permanent record of decisions promoted from `scratchpad.md` at the PR boundary.
Every entry below was **Answered by:** agent under goal autonomy. The full
context, alternatives and reversibility are in the scratchpad entry it names.

| # | Decision | Scratchpad |
|---|---|---|
| D1 | Two tables: `questions`, plus append-only `question_outcomes` with a unique (question, key) index. | W1 |
| D2 | `projectId` and `runId` are opaque, with no foreign key, so a deleted project or run never deletes an answer. | W2 |
| D3 | A credential-less browser navigation to `/questions/<id>` gets a data-free 302 to `/#/questions/<id>`. | W3 |
| D4 | The secret screen uses GateReeve's seven pattern classes and names, for parity with the CLI fallback. | W4 |
| D5 | Question and outcome bodies render as plain pre-wrapped text, with no markdown. | W5, W11 |
| D6 | "Needs input" takes nav index 09, without renumbering the canvas indices. | W6 |
| D7 | Status codes: 400 malformed, 404 unknown, 409 state or outcome conflict (the state check first), and 422 for refused content. | W7 |
| D8 | One answer per question, with revision 1. | W8 |
| D9 | A repeat create returns the stored question, in any state. | W9 |
| D10 | Input limits, with the KiB limits in UTF-8 bytes, and the list capped at 500 rows without pagination in v1. | W10, W18, W21 |
| D11 | Visual coverage comes from the fixture questions. Goldens come from the CI workflow, with human label approval. | W12, W21 |
| D12 | The local gate uses the pinned Bun 1.3.14 and a scratch `HOME`. No check is skipped. | W19 |
| D13 | `ROUTE_TABLE` uses a handler map to stay within the size budget. | W20 |
| D14 | The outcome replay compares links field by field (Postgres `jsonb`), and the outcome cap is enforced in a transaction. | W21 |
