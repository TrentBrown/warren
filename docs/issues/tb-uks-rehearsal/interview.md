# Interview - tb-uks-rehearsal

**Feature start:** 2026-12-16
**Status:** concluded

## 1. Authorization
- **Question:** How far should this run go?
- **Answer:** “Go ahead with the offline rehearsal in an isolated checkout, full rigor, with goal autonomy. Stop before provisioning.”
- **Answered by:** human
- **Decision:** Rehearse the proposed Warren UpCloud deployment configuration and bursts of 10–20 jobs. Include recovery and teardown preparation. Stop with a reviewed PR. No live infrastructure.

## 2. Scope and credentials
- **Question:** How should we exercise deployment?
- **Answer:** Render the real UKS application and add-ons with synthetic inputs, then inspect a Warren-built run pod. Exercise wiring without relying on access to a service.
- **Answered by:** agent
- **Options:** Start a disposable cluster, parse copied YAML, or render local Kustomize inputs and exercise production builders.
- **Decision:** Use client-only local rendering, synthetic identifiers and secret references, no account access. Keep the existing mock OpenTofu plan as a second, CI-backed input. Keep live scripts out of the execution path.
- **Reversibility:** A later authorized live smoke test can use the same checklist.

## 3. Capacity
- **Question:** How do we reconcile the worker ceiling with project admission?
- **Answer:** The user wants 10–20 concurrent threads with low idle overhead. The earlier UKS spike measured 2–3 pods per worker at 1 CPU and 2 GiB. Use a conservative two simulated slots per worker.
- **Answered by:** agent
- **Options:** Raise every project's cap, simulate only one large project, or compare default admission with an explicit project override.
- **Decision:** Give the development example a floor and start of 2 and ceiling of 10 workers. Preserve the default 3 active runs per project. Compare it with an isolated synthetic project opting into 20. No warm spares or gVisor in this exercise.
- **Reversibility:** Configuration and workload sizes are examples. No deployed defaults are changed.

## 4. Dispatch and recovery
- **Question:** What counts as a useful simulation?
- **Answer:** Track distinct logical jobs, admissions, deferrals, retry delays and completion against synthetic pod states. Document state protection and explicit stop conditions.
- **Answered by:** agent
- **Options:** A spreadsheet, a synthetic coordinator using Warren admission and error mapping, or changes to Warren and GateReeve production dispatch.
- **Decision:** Exercise Warren logic in-process with a bounded synthetic coordinator. No production coordinator, CLI, API or runtime behavior changes. Check normal bursts and sustained overload. Explain retry safety and the limits of rehearsal. Include backup, restore, teardown and later acceptance steps.
- **Reversibility:** Replace the workload model with measured traces in future without changing production dispatch.
