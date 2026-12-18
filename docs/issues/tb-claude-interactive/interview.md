# Interview - tb-claude-interactive

**Feature start:** 2026-12-18
**Status:** concluded

## 1. What can safely run?

- **Question:** Where can a sign-in wait execute without opening a live path?
- **Answer:** Exercise the real Kubernetes agent entrypoint with a synthetic worker dependency and share the control logic with the development page.
- **Answered by:** agent
- **Options:** Expand the browser mock alone, add a live API, or inject a closed offline path before agent setup.
- **Decision:** Use the third option. No environment switch, route, work callback, credential source, or deployed changes. Return a stopped exit even after positive evidence.
- **Reversibility:** Remove the optional dependency and fixture without migrating data.

## 2. Who can confirm the handoff?

- **Question:** How can a trusted operator and worker be represented offline?
- **Answer:** Use a fresh in-memory worker and distinct simulated operator and worker observations. Compare the full target before confirmation and again on return.
- **Answered by:** agent
- **Options:** A bearer link, browser terminal, or one-use in-process capability with a fixed launcher double.
- **Decision:** Require a separate confirmation of the intended operator, run, cluster, namespace, pod name and UID, container and expiry. Keep the lifetime and identity in memory.
- **Reversibility:** The simulation defines no wire contract. A real installation would need independent trust and direct native interaction.

## 3. What is the strongest result?

- **Question:** Does authentication authorize work?
- **Answer:** No. Model distinct authentication, eligibility and billing outcomes, with a short simulated readiness window only for explicit positive evidence.
- **Answered by:** agent
- **Options:** Trust a successful login, infer a plan from CLI status, or refuse when included use and exclusion of paid fallback are uncertain.
- **Decision:** Refuse uncertainty. Bound the wait from initialization to one minute, and readiness to thirty seconds. Dispose the simulated worker on every terminal path.
- **Reversibility:** Synthetic durations and outcomes can change with tests. Real use requires separate approval and evidence.
