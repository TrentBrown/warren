# Interview - tb-uks-dev-prep

**Feature start:** 2026-12-18
**Status:** concluded

## D1. Deployment boundary
- **Question:** How should this coexist with the pilots?
- **Answer:** Use an independent offline renderer with a fixed two-worker input for the existing UKS module and standalone Kubernetes resources.
- **Answered by:** agent
- **Options:** Patch the live overlay or build an isolated profile.
- **Decision:** Keep public ingress, provider secrets, optional database settings and scaling add-ons out by construction. Use loopback port-forward through restricted cluster access.
- **Reversibility:** Remove the standalone profile without touching the pilots.

## D2. Hard stop
- **Question:** How can we bound dispatch despite overrides and races?
- **Answer:** Combine a dedicated namespace, restricted pod security, scoped RBAC, quota, network isolation and fail-closed admission.
- **Answered by:** agent
- **Options:** Rely on Warren limits alone or enforce independent Kubernetes limits.
- **Decision:** Deny creation by default. Require an explicit second stage to permit one bounded synthetic pod, including pinned commands and images. Never give the runner a service token.
- **Reversibility:** Restore the locked policy and drain the existing run separately.

## D3. Offline inputs
- **Question:** How can standard workspace init clone without outside access?
- **Answer:** Use a disposable Git fixture in the prepared control and init images, a local Git rewrite and the fake forge.
- **Answered by:** agent
- **Options:** Allow public Git, run a mirror, or include a small deterministic fixture.
- **Decision:** Avoid external Git and provider credentials. Consume the separately reviewed synthetic worker by digest. Require trusted node pulls and leave the run namespace free of Secrets.
- **Reversibility:** Replace the dedicated images under a new profile after review.

## D4. Persistence
- **Question:** What should survive restart and rollback?
- **Answer:** Separate encrypted retained volumes for fresh application and PostgreSQL data, with coordinated encrypted backups and an isolated restore drill.
- **Answered by:** agent
- **Options:** Reuse existing databases, ephemeral storage, or fresh dedicated claims.
- **Decision:** Require verified storage and network controls before rollout, and use a dedicated non-superuser database owner for application migrations.
- **Reversibility:** Keep original volumes and snapshots until restore validation and explicit disposal approval.
