# Specification - tb-uks-pilot-a

**Feature:** tb-uks-pilot-a
**Design:** [design.md](design.md)

## Objective

Prepare Pilot A as a disposable UKS infrastructure experiment. Keep Warren on Playpen. Supply verifiable offline evidence and an operator procedure for a separate approval decision.

## Definition of Done

The global Definition of Done in the software development workflow applies. Full rigor.

## Failure model

Trusted checkout, installed tools, dependencies and normal public provider installation or trusted local mirror. No live state or credentials required. A mock-only plan and local rendering cannot test cloud authorization, scheduler behavior, image availability, network policy enforcement or elapsed time. A failed check must fail the rehearsal. No deployment path is invoked.

## Acceptance Criteria

- **AC1.** A documented standalone command without arguments verifies the real locked UKS module in a clean private temporary directory using fixed synthetic inputs, backend disabled and a mock provider plan only. Check exactly one router, network, cluster and workers group, Chicago us-chi1 dev-md, STARTER-4xCPU-16GB, two initial, min two, max three, fixed private subnet and operator /32 allow list, no kubeconfig fetch. Reject extra resources and wrong shape, count or bounds. Clean temporary files on success and handled failure. Reject CLI arguments. Keep cloud credentials, operator input files, kubeconfig, live state, auto-loaded variables and inherited Terraform CLI arguments out of the exercise. Permit public dependency downloads and trusted provider configuration.
- **AC2.** Use that mock plan's add-on output with the existing default local renderer. Verify the synthetic cluster ID, exactly the autoscaler Deployment with its five service account and RBAC objects, UpCloud provider, token by Secret reference, scale-down enabled, workers 2–3 and total max three. Reject unexpected inventory, wrong group or flags. No live executor, application overlay, real token, warm capacity, or Warren dependency in the standalone run.
- **AC3.** Supply and validate a dedicated synthetic workload manifest with a disposable namespace, three replicas of one inert public container, 1 CPU, 4 GiB memory and 10 GiB temporary storage requested and limited per replica, required same-workload anti-affinity on kubernetes.io/hostname, no service account token, privileged access, application data or secrets. Verify isolation and reject drift including changed resources, selector or placement. Report the conditional prediction of two placed, one waiting, three placed on distinct nodes, then zero replicas with a return target of two workers. Integrate in the existing UKS offline preview with positive and negative tests. Preserve existing pilot and burst behavior. Label predictions as unobserved.
- **AC4.** Link a guide and fillable approval and observation checklist. Distinguish offline checks, pre-spend gates and separately authorized actions. Cover account headroom and cost including replacement and retention, private networking, tool and image compatibility, scoped credentials, encrypted single-writer state and recovery, and a required recorded read-only review of the exact proposed plan and access before spending. Require a named stop owner, independent alarms, a $5 ceiling and four hours from the first charge. Start the timer before the first billable request. Stop testing by minute 120 and reserve the final two hours for recovery, teardown and billing checks. Require explicit scope for teardown before starting. Describe bounded steps and evidence for healthy two, unschedulable demand, autoscaler action, healthy three, load removal, drain and verified return to two, then authorized teardown and billing reconciliation. Include stop conditions, timeouts and handling of partial or failed runs. State why Playpen stays untouched, which #45 assumptions no longer apply to Pilot A and what secure remote Warren execution still needs. No live claims, spend, publication of images or provisioning.

## Rubric

| # | Criterion | Pass | Fail | Evidence |
|---|---|---|---|---|
| R1 | AC1 Isolated plan | All AC1 plan, argument, isolation and cleanup checks hold. | Wrong resources, ambient inputs or missed failure. | Mock run, source review and failure tests. |
| R2 | AC2 Autoscaler | Actual mock output renders only the six expected objects with correct identity and limits. | Drift accepted or application path included. | Render checks, negative tests and diff. |
| R3 | AC3 Scheduling | Bounded fixture, required hostname separation, conditional predictions and preview meet AC3. | Unsafe fixture, weak spread constraint, fabricated measurement or regression. | Manifest, drift tests and integrated preview. |
| R4 | AC4 Operation | All AC4 controls are explicit, including encrypted state, recorded pre-spend read-only plan and access review and the first-charge clock with two hours reserved. | Missing control or overclaim about live behavior. | Checklist, links and review of change scope. |

## Changes

Planning review clarified encryption, pre-spend review and when the operating clock starts.
