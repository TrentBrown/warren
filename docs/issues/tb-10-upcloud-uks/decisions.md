# Decisions - tb-10-upcloud-uks

**Feature start:** 2026-12-15

## D1. Keep provisioning outside this delivery

**Answered by:** human

Trent approved the [design](design.md) for a separately operated UKS instance and offline verification. OpenTofu configures initial capacity and Kustomize renders the autoscaler and optional add-ons. The pilot, Playpen migration and GateReeve runtime changes require separate decisions.
