# Decision Scratchpad - tb-9-k8s-doctor

**Feature start:** 2026-12-15

## 1. Bind probes to trusted subjects
- **Answered by:** agent
- **Options:** Give the doctor cluster-wide discovery access, trust labels alone, or use a fresh operator capture of the two named policies alongside named reads.
- **Decision:** Require a local policy snapshot from the same context and namespace. Match the shipped selectors exactly. Require same-node control, stable pods and bracketed positive samples. This addresses planning F1 while preserving the live access boundary. A stale snapshot remains an operator risk.
- **Reversibility:** Later permission profiles could let the CLI retrieve the two policies directly.

## 2. Keep authorization local
- **Answered by:** agent
- **Options:** Use profile defaults or require the selected loopback port and V1 environment key.
- **Decision:** Bind both run-state reads and the terminal check to the explicit port without following redirects. Test against conflicting profile settings as required by planning F2. The detail API omits the runtime backend. Use the live pod and its run label for Kubernetes identity and the Warren API for run IDs and states.
- **Reversibility:** Add another explicitly documented authentication profile separately.

## 3. Operator profile
- **Answered by:** agent
- **Options:** Generalize arbitrary workloads or support the standard trusted Warren Linux deployment.
- **Decision:** Use fixed diagnostic pod names, default to the claude process name and require exactly one matching descendant. Keep standard service DNS and known egress samples. Use a compact pretty table and the existing doctor JSON formats.
- **Reversibility:** Add profiles through separately tested options.
