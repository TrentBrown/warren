# Design - tb-uks-starter16

## Problem

Warren’s own project requests 8,192 MiB per Kubernetes run. An 8 GiB worker cannot reserve memory for the system and still satisfy this request. The current preflight checks only 24,576 MiB of spare RAM across three workers. This leaves the intended larger pilot under-checked.

## Intent

Change the offline Chicago pilot to STARTER-4xCPU-16GB and make its checks consistent with the selected capacity. Leave draft #45 and its historical evidence intact. Deliver a separate reviewed, unmerged PR from main at 78a14053 in an isolated checkout.

## Chosen shape

- Keep us-chi1, dev-md and one workers group at initial two, minimum two, maximum three. Replace the exact Starter allowlist entry in the shared OpenTofu module and the pilot generator. Keep valid Cloud Native configurations, the 2–10 example and existing count validation. Reject old 8 GiB Starter kits before transport and reject the old plan at module validation. Document the compatibility break. Require fresh inputs, kit and evidence for the new merged release.
- Use one pilot definition for generation and quota arithmetic. Require 49,152 MiB of memory, 12 cores, three public IPv4 addresses, one managed cluster, one network and one router beyond declared usage. Preserve input validation, redaction and the read-only transport sequence. Test exact and one-unit-short boundaries with nonzero usage. Check that low headroom stops before registry calls.
- Keep the private input schema unchanged. Require separate operator confirmation of at least 150 GiB Standard worker allocation plus 15 GiB of application claims at the actual storage tier. Check account-wide usage and replacement overlap. Require physical and schedulable headroom including system services, upgrade images and actual project overrides. One 8 GiB job or two ordinary jobs per worker is an illustrative target only. The admission code cannot guarantee it. Unknown or unsafe placement blocks provisioning.
- Update the operator guide and entry points with public plan and pricing links, monthly and hourly USD estimates, exclusions, burst limits and a fresh preflight requirement. Verify generated kit, quota boundaries, stale kit checks, mocked OpenTofu plans and rendered autoscaler without a cloud account or registry.

## Alternatives considered

A two-core worker leaves 900 millicores after an illustrative 500m reserve and the three services’ 600m requests. A typical job requests 1000m. A second group adds complexity. Generic Starter support admits unreviewed sizes. Tier-aware automatic disk checks require a broader account usage contract.

## Constraints

No cloud account access, image publication, live registry probe, provisioning, deployment, spending, live jobs or merge. No changes to queueing, run resources, operator credentials, dependency manifests, provider lock, shared rehearsal defaults or historical preflight evidence. Verification uses local fixtures and mock transports. Hosted code review and CI are part of PR delivery.

## Risks

Mock checks cannot establish live account eligibility, cost, disk space, throughput or safe scheduling. Existing 8 GiB Starter module users must assess the incompatible input separately before any upgrade. Never apply against existing infrastructure as part of this change.
