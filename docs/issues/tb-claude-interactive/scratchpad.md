# Decision Scratchpad - tb-claude-interactive

**Feature start:** 2026-12-18

The [design](design.md) bounds the implementation to synthetic interaction.

## [1] Keep the offline worker in the development fixture

[x] **Promote**

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** The fixture can move to a shared package if a future approved use needs it.

**Blast Radius:** Development page, Kubernetes entrypoint dependency and test doubles

Keep the import-free lifecycle with the existing offline UI. Inject it through a narrow wait interface in the entrypoint tests. Runtime code has no dependency on the development package and needs no build configuration change.

**Triggered by:** The UI composite build would need new TypeScript configuration to consume a separate core file.

**Alternatives considered:**
Add the core file to the UI composite build, or duplicate the state machine.
