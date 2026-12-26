# Interview - tb-76-decision-limits

**Feature start:** 2026-12-26
**Status:** settled

## 1. What does the opt-in cover?

**Question:** Which judgments can the offline exercise model?
**Answer:** Match an exact human instruction or prepare a proposal for a human.
**Answered by:** agent
**Decision:** Use one narrow, single-use example per subject and action. A match has no operational effect.
**Options:** A standing permission risks repeated actions. Prose alone would leave expiry and replay untested.
**Reversibility:** Revise the examples without migrating data or granting permissions.

## 2. What counts as human evidence?

**Question:** Can a sender name establish a decision?
**Answer:** A shared operator identity cannot distinguish a person from a recommendation.
**Answered by:** agent
**Decision:** Represent independently checked human records as separate fixture inputs. Require exact subject and content, current limits, and governing clearance. Escalate uncertainty.
**Options:** Trusting labels would admit self-approval. Implementing an identity system exceeds #76.
**Reversibility:** Replace the assumed evidence in a future design review without changing Warren.
