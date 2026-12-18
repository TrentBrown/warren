# Try Claude sign-in offline

Rehearse one trusted thread on a fresh simulated Kubernetes worker. The development page and the Kubernetes agent entrypoint exercise the same in-memory wait. The page uses its own double and sends no application requests. Neither path can sign in or start work. All names, results and times are synthetic.

## Run the demonstration

With the UI dependencies installed, run `bun run ui:dev` at the repository root. Open `/claude-signin.html` on the local address Vite prints. Leave the Warren backend off. The production build excludes this page.

1. Find **Offline simulation**, **review-notes-1** and **Awaiting sign-in**. Check the pod name and UID. The one-minute wait starts when the worker is claimed.
2. Select **Sign in**. In **Simulated trusted local launcher**, check the operator, run, cluster, namespace, pod, UID, container and UTC expiry. Cancel if anything differs. Do not enter account details in Warren.
3. Select **Confirm handoff** once. Only now do the synthetic outcomes appear. In a future approved implementation you would interact directly with unmodified Claude Code on that worker outside Warren.
4. Select **Included subscription**. This fixture asserts successful authentication, eligibility, included capacity and exclusion of paid fallback together. Readiness lasts at most 30 seconds. Work stays stopped.
5. Select **New demo** for a different run and pod. Reloading discards the exercise and restarts its display numbering. The new worker cannot accept an earlier confirmation or reply.

| Try | Expected result |
|---|---|
| Cancel before confirmation, in the launcher or while ready | The worker is released. |
| Wait 60 seconds from initialization before submitting a result | The handoff times out, even if you just confirmed it. |
| Select **Signed in only**, **No subscription** or **Unclear subscription** | Included use is unverified and the attempt ends. |
| Select **Unclear billing** or **Paid fallback possible** | The attempt ends because Warren cannot rule out charges. |
| Select **Expired sign-in** or let readiness expire | Warren reports expiry. |
| Select **Simulate pod replacement** or **Simulate worker loss** | A changed UID under the same name or loss of observation invalidates the attempt, including readiness. |

## Exercise the worker boundary

Run `bun test src/core/offline-signin.test.ts src/runtime/k8s/agent-entrypoint src/ui/src/claude-signin`. With Chromium installed, run `bun run check:ui-visual --build claude-signin.pw.ts` for rendered checks.

The [entrypoint tests](../src/runtime/k8s/agent-entrypoint.offline-signin.test.ts) pass an optional `offlineSignIn` double to [runAgentEntrypoint](../src/runtime/k8s/agent-entrypoint.ts). No environment flag, HTTP route or deployment selects it. Without that dependency the existing agent path is unchanged. The exercise rejects a missing or different run, another runtime or a second claim. It waits before reading prompts or callback credentials, draining the inbox, preparing the agent workspace, spawning an agent, emitting events or collecting artifacts. It exits nonzero on termination, even after simulated readiness. The earlier Kubernetes workspace init container is outside this test.

The [lifecycle](../src/core/offline-signin.ts) compares the current simulated operator and worker with the fixed target at each step. Confirmation and the resulting launcher each require the original in-memory object for that phase. A copied object, old reply or duplicate click cannot grant or extend readiness. Cancellation, signal, loss, replacement, timeout and refusal close the double. This releases only in-memory resources. No pod is created or deleted.

## What remains blocked

- **Native interaction.** Anthropic's [CLI reference](https://code.claude.com/docs/en/cli-reference) documents native sign-in and authentication status. It does not establish a trusted handoff from Warren to one native sign-in process in a specific pod. A future proposal must verify the installation, origin and operator independently, recheck the live target and expiry, and restrict interaction to that process. No general shell or browser terminal. Login links, codes, terminal traffic, credentials and session state must stay outside Warren, logs and artifacts.
- **Permission and billing.** Review Anthropic's [hosting and credential rules](https://code.claude.com/docs/en/legal-and-compliance) for the exact workload. Direct operator sign-in to an unmodified binary is distinct from offering account login in Warren. [Authentication methods](https://code.claude.com/docs/en/authentication) can have different billing paths. Login status does not establish included capacity, authorization for this workload or prevention of paid fallback through expiry and exhaustion. No supported proof of those guarantees was identified here. Stop if any remains unresolved.
- **Isolation and cleanup.** Require a fresh isolated worker with no inherited credentials or shared session state. Prove revocation and cleanup on cancellation, timeout, replacement, loss and crashes before approving live use. Do not pool, retry automatically or reuse the worker.

Live sign-in and dispatch require separate approval. [Provider policy #50](https://github.com/TrentBrown/warren/issues/50) and [the proposed live pilot #51](https://github.com/TrentBrown/warren/issues/51) remain separate.
