# Specification - tb-uks-starter16

**Feature:** tb-uks-starter16
**Design:** [design.md](design.md)

## Objective

Select four-core 16 GiB Starter workers for the bounded Chicago pilot. Check their full memory footprint above declared usage before attempting image checks. Deliver a separate unmerged change without live operations.

## Definition of Done

The global Definition of Done in the software development workflow applies. Use full rigor.

## Failure model

Use trusted local Linux tools and synthetic fixtures with the locked provider. A kit for the prior release, invalid group bounds or an unsupported Starter identifier must fail before use. Missing, malformed and insufficient quota readings must stop the probe before registry contact. Limits are totals, so compare against declared usage plus the required increment. Invalid private inputs and malformed responses retain existing redacted failures. Account visibility, tier quotas, actual bill, worker boot disk space and effective placement are outside the offline proof. Unconfirmed live prerequisites block deployment. Preserve the profile schema, security checks, Cloud Native rehearsal, project cap, provider lock and historical preflight evidence. No cloud account access, credential collection, live pulls of Warren images, publication, provisioning, deployment, spending, live jobs or merge.

## Acceptance Criteria

- **AC1.** Local prepare generates us-chi1 and dev-md with exactly one workers group, STARTER-4xCPU-16GB, min 2, initial 2, max 3. A matching kit passes check. Keep private file and no-overwrite checks. Check and probe exit 1 with only “Unverified: pilot kit and render.” and zero transport calls on stale Starter 8 GiB or Cloud Native worker values, changed maximum, or drift in operator.json or kustomization.yaml.
- **AC2.** Replace the shared module’s exact Starter allowance with STARTER-4xCPU-16GB. Reject 4-core 8 GiB, 2-core 16 GiB, malformed or suffixed Starter IDs, a zero minimum, a fractional count and inverted bounds. Retain the Cloud Native predicate and examples. Mock the generated pilot and assert region, control plane, one group, plan, initial count and 2–3 bounds. Verify rendered autoscaler flags --nodes=2:3:workers and --max-nodes-total=3 through the existing preview. Preserve the 2–10 rehearsal.
- **AC3.** Derive worker-related quota increments from the pilot definition used by generation. With the existing declared usage schema require at least 12 cores, 49152 MiB RAM, 3 public IPv4 addresses, 1 managed cluster, 1 router and 1 network beyond usage. Exact headroom with positive usage passes to mocked image checks. A one-unit deficit on each dimension separately, the old 24576 MiB spare memory, missing, nonnumeric, fractional or null limits stop at the single account call with the existing redacted quota failure. Retain transport, credential and registry checks.
- **AC4.** Update current pilot guidance and module entry points. Document the incompatible old Starter size, new kit and fresh revision-specific preflight, unchanged separate example, 50 GiB Standard disk and IPv4 bundle, public source links, dated monthly USD estimates for two and three nodes including application claims, marginal USD cost per additional worker per started hour and exclusions. Explain the 8 GiB project, the three-worker burst ceiling, and the distinction between manual refusal and pending work. Label one 8 GiB job or two ordinary jobs per worker as illustrative targets only, with no admission or placement guarantee. Require account-wide usage, zone, eligibility, billing, replacement overlap, network, recovery, time and spend checks. Separately require at least 150 GiB Standard worker capacity plus 15 GiB application claims at the verified tier, usable and schedulable node headroom for worst permitted co-location including project overrides, system costs and images. Unknowns block provisioning. Keep #45 historical results intact and require separate authorization for live work.

## Rubric

| # | Criterion | Pass | Fail | Evidence |
|---|---|---|---|---|
| R1 | AC1 Generated kit | The generator, fresh check, private file behavior and five stated drift cases satisfy AC1. | A wrong plan, accepted drift, weakened private checks or premature call fails. | Inspect generated variables and run pilot fixture tests with kubectl installed, including stale check and probe outputs and call counts. |
| R2 | AC2 Infrastructure | The exact Starter selection, negative validation cases, untouched Cloud Native path and pilot render satisfy AC2. | An unintended plan passes, a count check is masked by invalid plan syntax, a render differs or a mock fails. | Inspect validation and execute deploy/upcloud/check-uks.sh with OpenTofu 1.13.11 and the locked mock provider, then the standalone rehearsal. |
| R3 | AC3 Quotas | The six increments, shared definition, nonzero usage, exact success, deficit and malformed limit failures meet AC3. | A stale threshold, missing dimension, permissive failure, diagnostic leak or early registry call fails. | Inspect the calculation and exercise mock account and registry calls, including 49151 and 49152 spare MiB and the old threshold. |
| R4 | AC4 Operating guidance | The current guides cover the AC4 sizing, monthly and hourly costs, illustrative burst targets and absence of enforcement, prerequisites, uncertainty and migration requirements. | Incorrect arithmetic, stale instructions, omitted conditions or live readiness claims fail. | Trace guide values to public references, fixtures, manifests and project settings. Recalculate costs and inspect the changed paths against the scope. |
