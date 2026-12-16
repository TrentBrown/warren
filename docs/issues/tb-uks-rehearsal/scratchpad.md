# Decision Scratchpad - tb-uks-rehearsal

**Feature start:** 2026-12-16

## 1. Simulated inputs

- **Answered by:** agent
- **Options:** Parse HCL in Bun, require OpenTofu for each exercise or compare a committed fixture with real mock plan output.
- **Decision:** Use a bounded synthetic profile with a matching CLI stdin mode for the UKS preview. Use distinct fake registry and Git values so nothing needs the operator's identity. Keep the reported job counts scoped to a synthetic coordinator.
- **Reversibility:** Add a separate fixture and validator when another deployment shape is needed.

## 2. Planning review follow-through

- **Answered by:** agent under goal autonomy
- **Decision:** Require a generated pod to inherit pull credentials from the default account. Mutation tests change the account, alias and pull list independently while keeping automount disabled.
- **Decision:** Exercise Warren's queue directly at 49 and 50 other nonterminal pods. Assert the write count after admission and after refusal. No coordinator queue approximates this check.
- **Remaining uncertainty:** The rehearsal cannot verify installed pull credentials or concurrent admissions.
