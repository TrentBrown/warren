# Design - tb-76-decision-limits

**Status:** proposed for independent review

## Problem

Warren #76 and the #21 trial plan call for offline evidence before considering coordinator discretion. Under the shared operator credential, a sender label cannot distinguish a person's answer from an agent's suggestion.

## Intent

Keep each consequential choice with its existing human and governing authority. Show exactly when a coordinator could identify a route for existing words or recommend a next step.

## Chosen shape

Pair a standalone design note with a Bun test beside it under docs/design. Use closed, invented fixtures, no imports from production and no exported evaluator. Compare the coordinator request to a separate, independently confirmed human opt-in and trusted current state. Bind issuer, coordinator, project, run, workflow where applicable, mandate revision, specific question or task revision, action and exact content. Require a current unique grant, bounded time window, known revocation state, one unused opportunity and clear governing policy. Missing or conflicting evidence returns human review. A proposed change cannot rewrite these inputs.

Exercise four concrete cases. Route an exact independently confirmed human answer to its open ordinary question or quote the exact approved instruction as clarification only with specific human direction. Recommend one same-scope retry within existing limits to the human without executing. Escalate a scope request to the human and governing process without delivery. Show expected audit fields and outcomes for both matches and refusals, including invalidation, replay, agent recommendations, and reserved decisions. Explain how an authoritative ledger would recheck and consume the opportunity, without implementing storage or concurrency.

## Alternatives considered

A runtime switch or new skill instruction could be mistaken for authority. A prose matrix alone cannot exercise expiry at the boundary or a changed subject.

## Constraints

Human control remains the default. Skill guidance cannot replace Warren #28 transport checks or GateReeve mandate checks (#267). Mandatory workflow decisions, scope changes, cancellation, redispatch, merges, deployment, release and new spending retain separate authorization. No live trials, service, plugin, CLI, adapter, release or access changes.

## Open risks

The examples assume trusted records and semantic classification. They cannot authenticate a human, prove inbox consumption or detect disguised scope changes automatically. State those limits and fail closed on uncertainty.

## Changes

Initial design for #76.
