# Interview - tb-relay-image-pull

**Feature start:** 2026-12-20
**Status:** settled

## 1. How narrow can the reference be?

**Question:** How narrow can the reference be?
**Answer:** The relay already renders a stopped Deployment with two distinct pinned images. Only the kubelet needs a name.
**Answered by:** agent
**Decision:** Allow one optional pullSecret choice of relay-pull-a or relay-pull-b on the relay input. Require the opted-in images to share the registry and repository parent. Keep all worker and client contracts closed.
**Options:** Free-form names could alias transport identities. A service account or node default widens access. Fixed names support replacement without arbitrary references.
**Reversibility:** Remove the field and regenerate to restore the original output. Revoke any issued grant separately.

## 2. Which quotas change with opt-in?

**Question:** Which quotas change with opt-in?
**Answer:** None. The generic renderer has no relay quota. The separately locked rehearsal must stay locked.
**Answered by:** agent
**Decision:** Specify a distinct proposal for one staged pull Secret with zero pods and claims. Count a replacement and both transport identities independently. Require separate authorization for every increase and subsequent test.
**Options:** Embedding a relaxed quota risks premature activation. Removing quotas weakens the boundary.
**Reversibility:** Return to zero after verified cleanup. Preserve the original review envelope unchanged.

## 3. What would prove node authentication?

**Question:** What would prove node authentication?
**Answer:** A started Pod or Always policy alone cannot establish which credential worked or exclude cache hits.
**Answered by:** agent
**Decision:** Require four separately recorded cold pulls under later approval, correlated to reader identity, exact digest and actual node, plus denial controls. Keep site evidence in a separate private packet.
**Options:** Coordinator downloads and warm restarts cannot prove kubelet behavior. Dedicated single-image probes can avoid transport activation.
**Reversibility:** The plan can be revised before any test. Execution requires a separate approval and cleanup procedure.
