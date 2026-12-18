import type { OfflineSignIn } from "../../core/offline-signin.ts";
import { claudeCodeAdapter } from "../adapters/claude-code.ts";
import type { AgentEnvSource } from "./agent-entrypoint-env.ts";

// Exercise only the pre-work wait. Never pass an environment, callback,
// prompt, adapter or continuation into the synthetic worker.
export async function waitForOfflineSignIn(
	worker: OfflineSignIn,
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
	} finally {
		clearInterval(timer);
		worker.cancel();
	}
	// Even full synthetic proof can only expire or be revoked.
	return 1;
}
