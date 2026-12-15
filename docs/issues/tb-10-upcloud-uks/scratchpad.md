# Decision Scratchpad - tb-10-upcloud-uks

**Feature start:** 2026-12-15

See [decisions.md](decisions.md) for the approved scope.

## S1. Provider and storage

**Answered by:** agent

**Decision:** Pin UpCloud 5.50.1 and keep the provider's default Cloud Native disk settings. Check disk sizing with a live plan before provisioning.

**Options:** Set an explicit disk block like the spike or rely on the plan defaults. The optional block has an upstream report of replacement drift (UpCloudLtd/terraform-provider-upcloud#976).

**Reversibility:** Change the settings before creation. Existing groups may require replacement.

## S2. Offline verification

**Answered by:** agent

**Decision:** Run the local preview in a dedicated path-filtered PR workflow. Use the same Bun tooling as the application and stage add-ons in a temporary Kustomize directory.

**Options:** A manual preview alone leaves the infrastructure tests outside CI. Folding new CLI dependencies into the general suite would affect unrelated work.

**Reversibility:** The local entry point also runs independently of the workflow.
