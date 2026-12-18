import { claudeCodeAdapter } from "../adapters/claude-code.ts";
import type { AgentEnvSource } from "./agent-entrypoint-env.ts";

/** The entrypoint can wait for closure, but cannot confirm a handoff or receive a login result. */
export interface OfflineSignInWait {
	claim(run: string | undefined): boolean;
	tick(): void;
	cancel(): void;
	readonly closed: Promise<void>;
}

// Exercise only the pre-work wait. Never pass an environment, callback,
// prompt, adapter or continuation into the synthetic worker.
export async function waitForOfflineSignIn(
	worker: OfflineSignInWait,
	env: AgentEnvSource,
	registerCancelSignal?: (handler: (signal: string) => void) => void,
): Promise<number> {
	const run =
		env.WARREN_AGENT_RUNTIME === claudeCodeAdapter.runtimeId ? env.WARREN_RUN_ID : undefined;
	if (!worker.claim(run)) return 1;
	const timer = setInterval(() => worker.tick(), 1000);
	try {
		registerCancelSignal?.(() => worker.cancel());
		await worker.closed;
	} catch {
		// Registration or wait failure must stop the exercise without relaying diagnostics.
		worker.cancel();
	} finally {
		clearInterval(timer);
	}
	// Even full synthetic proof can only expire or be revoked.
	return 1;
}
