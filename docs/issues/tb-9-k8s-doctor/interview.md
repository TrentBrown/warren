# Interview - tb-9-k8s-doctor

**Feature start:** 2026-12-15
**Status:** concluded

## 1. Scope
- **Question:** What should we deliver before provisioning?
- **Answer:** “Go ahead with #9 in an isolated checkout, full rigor, with goal autonomy. Stop before provisioning.”
- **Answered by:** human
- **Decision:** Implement [Warren #9](https://github.com/TrentBrown/warren/issues/9) through review. No provisioning or live cluster operations here. Cost estimates are separate advice.

## 2. Target
- **Question:** What should the operator supply?
- **Answer:** A trusted live disposable restricted run, an earlier terminal run, a private port-forward to that Warren instance, and diagnostic witnesses. This tests real runtime behavior without giving the command lifecycle control.
- **Answered by:** agent
- **Options:** Create runs and pods on demand, parse saved evidence, or inspect operator-prepared subjects.
- **Decision:** Use explicit existing subjects in a named kubectl context. No discovery of unrelated workloads. Keep existing doctor modes unchanged.
- **Reversibility:** A later operator workflow can automate preparation independently.

## 3. Evidence
- **Question:** How strict should the readiness verdict be?
- **Answer:** Inconclusive observations fail with a useful hint. Control observations separate network denial from an absent destination. Require actual running images and registry checks at launch. A cached start alone is insufficient.
- **Answered by:** agent
- **Options:** Static configuration lint, live positive and negative observations, or optimistic skips.
- **Decision:** Use observed behavior and fail closed. Only the optional RuntimeClass can be absent when unrequested and unused.
- **Reversibility:** Additional providers and probes can reuse the same result contract.

## 4. Validation
- **Question:** How much evidence is possible now?
- **Answer:** Run the command against simulated kubectl and HTTP responses, exercise probe logic under controlled local conditions and document the later live rehearsal.
- **Answered by:** agent
- **Options:** Provision a cluster, depend on static review, or rehearse locally.
- **Decision:** Local rehearsal only. No real API credentials, cloud calls, running agent jobs or cluster provisioning in validation.
- **Reversibility:** Repeat on a separately authorized existing cluster later.

## 5. Review clarifications
- **Question:** Which evidence can belong to a single report?
- **Answer:** Match control placement to the run node, bracket isolation with controls and recheck pod and run identities. Use the existing V1 operator key contract for the scoped terminal check.
- **Answered by:** agent
- **Options:** Accept unmatched samples, allow a separate signing input or support only the known deployment profile with stable witnesses.
- **Decision:** Require the known profile and stable subjects. These constraints resolve the three planning findings.
- **Reversibility:** Add other authentication profiles or witness strategies in a later change with their own tests.
