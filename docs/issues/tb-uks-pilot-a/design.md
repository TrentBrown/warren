# Design - tb-uks-pilot-a

## Problem

Trent wants Warren to stay on Playpen and UpCloud to supply disposable capacity. The full deployment would install a second Warren server and PostgreSQL and ask for application credentials. Its synthetic tests do not establish actual autoscaling.

## Intent

Prepare a standalone, no-spend rehearsal and a bounded operator procedure for later approval. Success today means the infrastructure plan, manifests and procedure agree. Live behavior remains unproven.

## Chosen shape

Use the existing locked OpenTofu module in a private temporary directory with a dedicated mock-only plan. Select one Chicago dev-md group of STARTER-4xCPU-16GB workers, initial and minimum two, maximum three. Validate the four expected resources and scope. Feed its synthetic output through the existing local add-on renderer without optional components. Verify autoscaler limits, secret reference and inventory. Leave the live module, defaults and Warren kit unchanged.

Review a separate static synthetic namespace and workload with no credentials or application data. Three replicas reserve bounded CPU, memory and local storage with mandatory hostname separation. Two eligible workers can fit at most two replicas. One waits for the third. Remove all demand to allow scale-down. This exercises scheduling pressure, not computational throughput. Provide a standalone preview with automated negative tests and integrate into the existing offline UKS check.

The operator guide separates preparation, approval and future actions. Include a private input checklist, cost and time limits, encrypted single-writer state, read-only review of plans and access, preconditions for live compatibility and permissions, expected observations, timeouts, failure stops, teardown and billing reconciliation. Do not supply a live executor. Keep Playpen remote dispatch and callbacks outside this exercise and explain the later work.

## Alternatives considered

A Warren deployment needs application secrets and obscures infrastructure failures. Saturating memory or CPU makes the trigger depend on unknown system reservations. Hard anti-affinity gives a testable constraint with small idle containers.

## Constraints

No live cloud calls in the rehearsal, provisioning, spend, uploads, changes to Playpen, transfers of state, real agents, private inputs or merge. Tool installation may need public downloads. Retain the two to three bounds. Keep #45 and the larger burst experiment separate.

## Open risks

Live account headroom, service limits, image and autoscaler compatibility with the selected UKS version, topology labels, provider integration, drift, rate limits, stabilization time and cleanup need evidence at the appropriate gate. The offline result cannot authorize live use.

## Changes

Initial design.
