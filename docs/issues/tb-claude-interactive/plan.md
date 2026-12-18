# Plan - tb-claude-interactive

## Strategy

Move the decision logic into an import-free development fixture consumed by the UI and injected into the Kubernetes entrypoint under test. Use in-memory doubles only. Keep all work-producing interfaces off this path.

## Steps

- **P1.** Implement a fresh worker with a fixed synthetic target and independent observation. Bind the one-use handoff to confirmation. Exercise identity, eligibility, clocks, loss, cancellation, release and replay with deterministic Bun tests. **Advances:** R3, R4, R5.
- **P2.** Integrate an optional offline worker at the entrypoint before the agent path. Test matching and wrong starts, signals, stopped exit, isolation and default behavior. **Advances:** R1, R4, R6.
- **P3.** Update the existing page and tests for confirmation, failure outcomes, fresh starts and timer delivery. Update the guide with the provider boundary and outstanding prerequisites. **Advances:** R2, R3, R4, R5, R6.

## Verification

Run focused Bun and rendered Chromium tests. Check the build, full rendered suite and Warren commit gates. Verify the pinned feature with the affected suites and code health. Assess the full rubric independently, scan dependencies and check hosted CI before acceptance.
