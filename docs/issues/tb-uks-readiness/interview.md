# Interview - tb-uks-readiness

**Feature start:** 2026-12-16
**Status:** concluded

## 1. Authority
- **Question:** What is the endpoint?
- **Answer:** “Go ahead with the deployment readiness workstream in an isolated checkout, full rigor, with goal autonomy. Stop before provisioning.”
- **Answered by:** human
- **Decision:** Prepare Warren for a UKS pilot through a ready unmerged PR. No live deployment.

## 2. Pilot inputs
- **Question:** How should operator-specific inputs be prepared without guessing real values?
- **Answer:** Preserve the prior rehearsal. Generate a private pilot kit on demand from validated operator choices, separate from the source tree. Exercise it with synthetic inputs here.
- **Answered by:** agent
- **Options:** Hand-copy the example, commit operator values or generate dedicated private inputs.
- **Decision:** Use us-chi1 and dev-md as the pilot profile, with two initial and minimum workers, ceiling three. Retain a time limit, budget, backup destination reference and stop owner in a private checklist. Keep live credentials external.
- **Reversibility:** Generate fresh inputs in another directory before any apply. The main example stays at 2–10.

## 3. Access and proof
- **Question:** Which checks can run in this workstream?
- **Answer:** Build and smoke-test local images. Use doubles for the read-only cloud and registry clients. Require deliberate operator invocation and the exact required inputs for external checks.
- **Answered by:** agent
- **Options:** Assume access, contact real accounts during development or test a separate opt-in probe locally.
- **Decision:** No live operator profile or UKS credential directory was supplied. Avoid personal credentials, registry writes, cloud operations and any cluster. Report untested access honestly.
- **Reversibility:** Run the read-only probes later with private settings and already published tags.

## 4. Coordinator
- **Question:** Where does backpressure testing belong?
- **Answer:** Verify the actual Warren dispatch interface with a loopback fixture. Preserve the concurrent CLI work on the separate detach branch.
- **Answered by:** agent
- **Options:** Change queue policy, edit coordinator dispatch or test current behavior independently.
- **Decision:** Characterize refusals and ambiguous outcomes, provide a recovery procedure and stop short of adding production retries.
- **Reversibility:** The tests can be adapted to the other coordinator's eventual interface. No dispatch behavior changes here.
