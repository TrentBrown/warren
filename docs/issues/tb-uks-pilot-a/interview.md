# Interview - tb-uks-pilot-a

**Feature start:** 2026-12-17
**Status:** concluded

## 1. Home and scope

- **Question:** Where will Warren run and what is authorized now?
- **Answer:** "I'm convinced now that I want to keep Warren on Playpen. Let's proceed with that goal. You may also go ahead with pilot A with full rigor and goal autonomy, stopping before provisioning for my approval."
- **Answered by:** human
- **Decision:** Keep Warren, its console and history on Playpen. Prepare Pilot A offline. Stop at an unmerged PR. No spend or provisioning.

## 2. Test boundary

- **Question:** Which parts of #45 should Pilot A use?
- **Answer:** Reuse the UKS infrastructure module and autoscaler only.
- **Answered by:** agent
- **Options:** Deploy the full application, edit the six-credential kit or build a separate infrastructure rehearsal.
- **Decision:** Isolate the rehearsal and preserve #45. Record the future private return path to Playpen as separate work. No credentials, agent images, real jobs or changes to Playpen.
- **Reversibility:** Removing the new preview leaves the full deployment path intact.

## 3. Trigger

- **Question:** How can three modest pods consistently ask for three workers?
- **Answer:** Require one replica per distinct worker hostname.
- **Answered by:** agent
- **Options:** Burn resources, inflate requests to near capacity or use hard anti-affinity with realistic requests.
- **Decision:** Three low-activity replicas with bounded resource reservations and hard anti-affinity. Test demand and removal. Separate predicted and measured outcomes.
- **Reversibility:** Use a disposable namespace. No changes to Warren placement.

## 4. Approval and operating limits

- **Question:** Which safeguards apply?
- **Answer:** Retain the planning ceilings and separate provisioning decision.
- **Answered by:** agent
- **Options:** Reuse the full application checklist, omit recovery or tailor it to disposable infrastructure.
- **Decision:** Retain $5 and four hours from first charge, including two hours for safe cleanup. Require owner, alarms, protected state and explicit scope for teardown before start. Use Deep GPT-6.3 Astra high review because quota, scheduling and cleanup errors have real costs.
- **Reversibility:** Revisit with the operator before any live authority.
