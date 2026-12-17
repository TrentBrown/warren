# Interview - tb-uks-burst

**Feature start:** 2026-12-17
**Status:** concluded

## 1. Scope

- **Question:** Should the recommendation to simplify admission and test Kubernetes scheduling proceed?
- **Answer:** "Go ahead with your recommendation, full rigor, with goal autonomy. Stop before provisioning."
- **Answered by:** human
- **Decision:** Work offline toward a separate unmerged PR. The user also raised concerns about subscription terms and parallelism.

## 2. Queue ownership

- **Question:** Where should accepted work wait?
- **Answer:** Let the Kubernetes scheduler see Pending pods.
- **Answered by:** agent
- **Options:** Add a Warren queue, rely on manual retries, or configure the existing admission and scheduler path.
- **Decision:** Use the existing controls. Distinguish rejected dispatch from Pending. No second queue, scheduler or blanket retries.
- **Reversibility:** A later decision can address durability or fairness independently.

## 3. Size and access

- **Question:** Which limits can change?
- **Answer:** Only opt-in offline examples.
- **Answered by:** agent
- **Options:** Remove caps, raise the subscription default or isolate a bounded burst policy.
- **Decision:** Exercise a 2–20 group and 20 same-project submissions. Preserve the small pilot, retain finite admission and namespace controls and send no model requests from Warren. Require separate provider authorization and account review before considering live use.
- **Reversibility:** Omit the optional configuration. The existing operator kit and deployment remain unchanged.

## 4. Evidence

- **Question:** How to evaluate scaling before provisioning?
- **Answer:** Use actual rendered settings, provider-generated pods and explicit capacity assumptions.
- **Answered by:** agent
- **Options:** Extrapolate slot counts, inspect only manifests or exercise the provider against an in-memory API.
- **Decision:** Use the real provider offline and show the limits of deterministic calculations. A Deep independent reviewer (GPT-6.3 Astra, high) is warranted by the interaction of scheduling, billing and subscription safety.
- **Reversibility:** Refine the assumptions after separately authorized measurements.
