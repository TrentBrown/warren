# Interview - tb-10-upcloud-uks

**Feature start** 2026-12-15

## D1. Scope and stopping point

**Question** Which part of the Warren pilot should go first?

**Answer** “Yes, go ahead with Warren #10 in an isolated checkout, with full rigor. Stop before provisioning.”

**Answered by:** human

**Decision** Prepare the infrastructure for [Warren #10](https://github.com/TrentBrown/warren/issues/10) in its own checkout. Use local validation and a simulated plan. Leave creation, rollout and live trials for a separate decision.

## D2. Developer workflow

**Question** What problem motivates the change, and what remains open?

**Answer** Trent wants to scale worker capacity up and down without managing a fleet of VMs. He asked whether to keep local jobs alongside cluster jobs, how to observe workers from T3 Code and how GateReeve runs fit.

**Answered by:** human

**Decision** The adoption decision is open. The issue covers infrastructure, so it can be evaluated independently of selecting a permanent runtime or moving existing workflows.

## Summary

The issue calls for OpenTofu resources and Kustomize add-ons. The spike established the private network requirement for node joins. Local evidence can show the intended resources, access rules and bounds. Actual capacity, service availability, cost and a future migration of GateReeve-managed dispatch require separate live evidence or design.
