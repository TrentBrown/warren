# Decisions - tb-cli-json-output

Triaged decisions for this feature.

- **Design-phase decisions** are interview Q1–Q25 in
  [interview.md](interview.md), summarized in [design.md](design.md). Trent
  answered Q24 (accept the bounded resume guarantee) and Q25 (continue past
  the round-6 hand-back) at the two parks. The agent answered the rest under
  goal autonomy.
- **Implementation-phase decisions** are D1–D5 in
  [scratchpad.md](scratchpad.md):
  - D1: the park and Trent's answer;
  - D2: the `tail` paging rule kept as designed;
  - D3: test file layout;
  - D4: the optional `CommandEntry.summary`;
  - D5: the server defect filed as TrentBrown/warren#26.

Material decisions with lasting effect:

1. `--json` equals `--output json`. json mode changes shape for existing
   `--output json` consumers. The PR release note states it.
2. `warren.cli/v1` records (`result`, `error`, `event`, `progress`), one per
   line. Each invocation ends with exactly one terminal record.
3. `warren tail` reads bounded pages in every mode. Its cursor has a 16-seq
   lookback window. An event stored after 17 or more newer events may be
   missed; Trent accepted that bound.
4. `serve --json` and `up --json` boot the server with
   `WARREN_LOG_LEVEL=silent`, and refuse any other explicit level.
5. The contract is rendered into the generated reference through
   `src/cli/reference.ts`; the generator script is unchanged.
