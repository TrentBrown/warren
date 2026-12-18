# Try Claude sign-in offline

Rehearse one trusted thread on a fresh Kubernetes worker. This development page uses synthetic data in browser memory. It has no access to a worker or account. Even a successful result leaves work stopped.

## Run the demonstration

Use a checkout with the UI dependencies installed. From the repository root, run `bun run ui:dev`. Open `/claude-signin.html` on the local address Vite prints. For example, use `http://localhost:5173/claude-signin.html` when Vite uses its default port. Leave the Warren backend off. The production build has no demonstration page.

1. Find **Offline simulation**, **review-notes-1** and **Awaiting sign-in**. Check the pod name and UID.
2. Select **Sign in**. The second panel represents a trusted launcher on your computer. Compare its target with the run above it. In a real design, you would interact directly with unmodified Claude Code inside that pod. Do not enter account details anywhere in Warren.
3. Choose **Included subscription** to simulate positive evidence. Readiness lasts 30 seconds. There is no action to dispatch the thread.
4. Select **New demo** for a new run and pod. Try the other outcomes below. Reloading discards the whole simulation and restarts its numbering.

| Try | Expected result |
|---|---|
| Cancel before or during sign-in | The attempt ends. |
| Leave the launcher unanswered for 60 seconds | The attempt times out. |
| Select **No subscription** or **Unclear subscription** | Warren cannot confirm included use and stops. |
| Select **Expired sign-in** or let readiness expire | Warren reports expiry. |
| Select **Simulate pod replacement** in the launcher or while ready | The UID changes under the same pod name. Warren invalidates the attempt. |

The time limits illustrate the flow. They say nothing about provider session lifetimes. Run `bun test src/ui/src/claude-signin` for wrong-run, wrong-pod, replay and deadline cases. With Chromium installed, run `bun run check:ui-visual --build claude-signin.pw.ts` for the rendered checks.

## What remains blocked

The simulated launcher receives the run, pod name, UID and attempt. It returns that binding and one of three results for ready, unconfirmed subscription or expired sign-in. Both panels run in the same page. Nothing authenticates a person or proves eligibility.

A real design needs separate decisions and authorization.

- **Browser to local helper.** Establish how a trusted installation verifies Warren's origin, the operator and a single-use request. Require explicit confirmation of the cluster, namespace, run, pod UID and container. Reject replay, replacement and stale results. The simulation implements no browser bridge.
- **Direct native interaction.** Restrict the connection to the intended Claude Code process in the selected worker. Keep the provider's native choices intact. Keep login links, codes, terminal traffic, credentials and session state out of Warren, its logs and its artifacts. A general shell is outside the design.
- **Worker lifecycle.** The [current entry point](../src/runtime/k8s/agent-entrypoint.ts) prepares and starts work. A real design would need a separate waiting phase before work, identity checks at each transition and confirmed cleanup on cancellation, timeout, replacement or loss. No pooling, automatic retry or state reuse.
- **Eligibility and billing.** Resolve whether the provider permits this hosting model, direct sign-in and intended workload. Require reliable evidence of the intended subscription, included capacity and exclusion of paid fallback through expiry or exhaustion. If permission or proof is missing, stop. A sign-in result alone cannot authorize a job.

[Provider policy #50](https://github.com/TrentBrown/warren/issues/50) and [the proposed live pilot #51](https://github.com/TrentBrown/warren/issues/51) remain separate.
