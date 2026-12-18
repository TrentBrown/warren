# Interview - tb-playpen-uks

**Status:** concluded

## 1. Placement

- **Question:** Where do Warren and its workloads belong?
- **Answer:** "I very much want to keep the Kubernetes cluster we're building. Don't touch that. I'm saying I don't want Warren to run within the Kubernetes cluster. I want it to stay on Playpen."
- **Answered by:** human
- **Decision:** Keep one server, database, console and local engine. Leave both live installations alone.

## 2. Grant

- **Question:** What is the authorization?
- **Answer:** "Go ahead and launch the integration sub-thread with full rigor and goal autonomy."
- **Answered by:** human
- **Decision:** Offline implementation, tests and independent review through a ready unmerged PR. No live operations, private transfers, publication of images, deployment, merge or spending.

## 3. Job type

- **Question:** What can cross the boundary today?
- **Answer:** Only a manually selected disposable synthetic job.
- **Answered by:** agent
- **Options:** General project dispatch, a separate installation, or a constrained synthetic placement on the regular run surface.
- **Decision:** Choose the last. A fixed fixture needs no real Git, model or operator credentials and cannot interpret prompts. Keep defaults and the locked in-cluster profile intact.
- **Reversibility:** Disable admission while recovering existing work. Broader job types require new review.

## 4. Ownership

- **Question:** How should a retry resolve an uncertain creation?
- **Answer:** Reconcile the same durable run. Never submit a second pod.
- **Answered by:** agent
- **Options:** Automatic retry, local fallback, or one persistent grant per fixture run.
- **Decision:** Pin the operator-selected run ID before any POST. Persist the profile binding and unique attempt in the existing database. Use conditional transitions and UID-guarded cleanup. Block ordinary clone and continue paths.
- **Reversibility:** New work uses a new grant only after inspection and cleanup. Never recycle a run ID.

## 5. Access

- **Question:** How should the two directions communicate?
- **Answer:** Use pinned private HTTPS endpoints and separate identities.
- **Answered by:** agent
- **Options:** General server access, a relay, or an isolated callback listener plus restricted Kubernetes client.
- **Decision:** Choose the listener. Use literal private IPs, independent trust roots, no worker DNS and explicit authenticated private image pulls. Fail closed pending live qualification of routes, admission, storage and pulls.
- **Reversibility:** Remove the profile and revoke both identities after drain.

## 6. Worker credential and history

- **Question:** What can identify the worker without a general credential or project?
- **Answer:** A per-attempt scoped bearer and projectless durable run.
- **Answered by:** agent
- **Options:** Bind an existing project and mount a Secret, or isolate both the history record and callback capability.
- **Decision:** Choose isolation. The existing schema cascades deletions from projects. Restrict pod read access and keep the bearer with the trusted entrypoint.
- **Reversibility:** Revoke after drain. Retain the run ID and result.
