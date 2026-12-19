# Decision Scratchpad - tb-playpen-uks

**Feature start:** 2026-12-18

## [1] Reserve a durable worker identity

[ ] **Promote**

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Migrate the reserved rows if a later general placement schema needs them.

**Blast Radius:** Run storage and recovery

Use a reserved worker ID with a projectless run and a conditional JSON descriptor for profile, attempt and UID. Leave the local sandbox handle empty.

**Triggered by:** A local restart must retain the external owner.

**Alternatives considered:**
Add a separate table or reuse local sandbox metadata.

## [2] Settle cancellation before a push grant

[ ] **Promote**

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Replace with a revocable delivery protocol before supporting other job types.

**Blast Radius:** Worker protocol

Refuse cancellation after granting a successful exit intent. Reconcile until a result or confirmed failure.

**Triggered by:** A worker may already be pushing when cancellation arrives.

**Alternatives considered:**
Allow an ambiguous cancelled result after push or delay all cancellation.

## [3] Keep registry credentials off the pod

[ ] **Promote**

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Revisit credentials under separate review while locked.

**Blast Radius:** Image pulls and namespace policy

Require a qualified node credential provider and pinned digests. Keep admission closed until pulls are proved.

**Triggered by:** A controller with pod create must have no access to private registry secrets.

**Alternatives considered:**
Mount a registry secret or allow anonymous access.

## [4] Show only the authorized fixture

[ ] **Promote**

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Close admission to hide the action.

**Blast Radius:** Dispatch console

Expose a separate action only for an open grant. Rebaseline the small UI addition with the measured bundle command.

**Triggered by:** Normal job input must stay local.

**Alternatives considered:**
Offer a general placement selector or require API-only dispatch.

## [5] Bound the callback wait separately

[ ] **Promote**

**Answered by:** agent

**Confidence:** HIGH

**Reversibility:** Tune under separate live qualification without changing identity or placement.

**Blast Radius:** Worker and offline tests

Allow twenty seconds on the private worker channel. Exercise TLS with disposable loopback listeners and run recovery tests on the database matrix.

**Triggered by:** A serialized callback can wait behind observations and a pod identity check.

**Alternatives considered:**
Use a single five-second timeout, or require a live cluster.
