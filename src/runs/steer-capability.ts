/**
 * Whether a run's harness can consume a steer (warren-3305), split out of
 * `./steer.ts` (file size). `steerRun` calls it before anything is written
 * or sent.
 */

import { StateTransitionError } from "../core/errors.ts";
import type { SteeringCapability } from "../core/wire.ts";
import { readSteeringCapability } from "../registry/steering.ts";

/**
 * Extract the frozen agent frontmatter from `runs.rendered_agent_json` (same
 * defensive shape `resolveCostCapUsd` uses) and read its declared steering
 * capability. `undefined` = the agent predates the flag (warren-3305) and
 * stays legacy fail-open.
 */
export function steeringCapabilityOf(renderedAgentJson: unknown): SteeringCapability | undefined {
	if (renderedAgentJson === null || typeof renderedAgentJson !== "object") return undefined;
	const frontmatter = (renderedAgentJson as Record<string, unknown>).frontmatter;
	if (frontmatter === null || typeof frontmatter !== "object") return undefined;
	return readSteeringCapability(frontmatter as Record<string, unknown>);
}

/**
 * warren-3305: fail loudly when the run's harness cannot consume the steer,
 * instead of recording `steer.sent` for a message nobody reads. 409
 * (`StateTransitionError`) because the conflict is between the request and
 * the run's current state/capability, not malformed input. An undeclared
 * capability is fail-open (pre-flag agents keep the historical behavior).
 *
 * `"spawn-only"` still allows steering a QUEUED run: the message waits in the
 * inbox and the runtime's `encodeInboxMessage` folds it into the prompt at
 * spawn. (The existing `sandbox_id` gate below may still reject a queued run
 * on the local topology — that error is already loud.)
 */
export function assertHarnessCanSteer(
	agentName: string,
	capability: SteeringCapability | undefined,
	runState: string,
): void {
	if (capability === undefined || capability === "mid-run") return;
	if (capability === "none") {
		throw new StateTransitionError(`agent "${agentName}" cannot consume steering messages`, {
			recoveryHint:
				"this harness declares steering: none — re-dispatch with the corrected prompt instead",
		});
	}
	if (runState !== "queued") {
		throw new StateTransitionError(
			`agent "${agentName}" only consumes steering at spawn; this run is already ${runState}`,
			{
				recoveryHint:
					"the harness folds inbox messages into the prompt at spawn and never reads them mid-run — re-dispatch with the corrected prompt, or steer before the run leaves queued",
			},
		);
	}
}
