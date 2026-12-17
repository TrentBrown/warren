# Interview - tb-claude-signin

**Feature start:** 2026-12-17
**Status:** concluded

## 1. Where does sign-in belong?

- **Question:** What should the operator experience?
- **Answer:** “requiring the user to authenticate when Warren threads are initialized.”
- **Answered by:** human
- **Decision:** Demonstrate the initialization boundary for one Claude thread offline.

## 2. Where should the simulation run?

- **Question:** How can the operator try this with no risk of enabling work?
- **Answer:** Give Warren's UI a separate development HTML entry with fixed in-memory data.
- **Answered by:** agent
- **Options:** Add a live run detail control, draw a static mockup or build a separate interactive fixture.
- **Decision:** Reuse Warren's theme and buttons. Leave the normal app, production entry, APIs and workers alone. Show the local launcher as an explicitly simulated second panel.
- **Reversibility:** Remove the fixture without changing deployed behavior.

## 3. What counts as success?

- **Question:** Can the operator use a previous result?
- **Answer:** Only a fresh simulated response for the active selection can show readiness.
- **Answered by:** agent
- **Options:** Cache a session, accept a generic confirmation or check a single attempt against the selected run and immutable pod identity.
- **Decision:** Compare attempt, run and pod UID. Model a one-minute handoff and short-lived readiness. Fail closed on changes, missing proof and expiry. No continuation into work.
- **Reversibility:** Timings are illustrative fixture choices. Real guarantees require separate design and approval.
