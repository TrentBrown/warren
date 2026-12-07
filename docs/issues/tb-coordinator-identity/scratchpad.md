# Decision Scratchpad - tb-coordinator-identity

**Feature start:** 2026-12-07

Working record of decisions made during this feature's lifetime. Append entries
across delivery branches and sessions. Triage at each PR boundary; promoted
entries are appended to `decisions.md`.

Each entry records **Answered by:** `human | agent`. Agent entries also record
their alternatives and **Reversibility:**; goal runs publish them on the PR.

Planning decisions D1-D14 are in `interview.md`.

## S1. Round-5 spec findings carried into implementation

**Question:** The spec review's round 5 left two medium findings (R10 does
not check the summary in the warren#23 comment; R11 does not check the
`code` and `message` fields of `--json` error records). Edit the spec (round
6 hands back) or carry them?

**Options:** (a) edit the spec and start round 6, which hands back to the
human; (b) leave the spec as authorized and meet both in implementation.

**Answer:** (b). Round-policy/1 treats them as non-blocking at round 5, and
AC9 and AC10 already require the behavior. The #23 comment will carry a
summary, and the R11 tests will assert `error.code` and `error.message`.

**Answered by:** agent
**Reversibility:** a later amendment can tighten R10 and R11.
