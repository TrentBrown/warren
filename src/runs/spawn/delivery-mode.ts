/**
 * Dispatch-time validation of a run's delivery mode (docs/design/governed-delivery.md).
 *
 * A governed run pushes only an operator-authorized exact commit, and only
 * to its own pinned topic branch. Two cases are refused before any side
 * effect, meaning before the clone refresh or the run row exists:
 *
 * - The active runtime provider does not implement the governed finalize
 *   (`capabilities.governedDelivery`). Its finalize would otherwise push HEAD.
 * - The push target is the project default branch, or the run's own base ref
 *   (the existing-branch and repair patterns, where branch = base). A governed
 *   continuation pins `baseCommit` and targets the topic branch with
 *   `targetBranch`, so its base ref stays the integration branch.
 *
 * Standard dispatches pass through untouched.
 */

import { ValidationError } from "../../core/errors.ts";
import { isRunDeliveryMode, RUN_DELIVERY_MODES, type RunDeliveryMode } from "../../core/wire.ts";
import type { RuntimeCapabilities } from "../../runtime/contract.ts";

export function validateDeliveryMode(input: {
	readonly deliveryMode: RunDeliveryMode | undefined;
	readonly capabilities: Pick<RuntimeCapabilities, "governedDelivery">;
	readonly pushTarget: string | undefined;
	readonly defaultBranch: string;
	/** The run's resolved base ref (`existingBranch ?? ref`); undefined ⇒ the default branch. */
	readonly baseRef?: string;
}): void {
	if (input.deliveryMode !== "governed") return;
	if (input.capabilities.governedDelivery !== true) {
		throw new ValidationError(
			"the active runtime provider does not support governed delivery; refusing to dispatch",
			{ recoveryHint: "dispatch without delivery.mode or use a provider that supports it" },
		);
	}
	if (input.pushTarget !== undefined && input.pushTarget === input.defaultBranch) {
		throw new ValidationError(
			`governed delivery cannot target the project default branch '${input.defaultBranch}'`,
			{ recoveryHint: "use a topic targetBranch, or omit it for a composed branch" },
		);
	}
	if (input.pushTarget !== undefined && input.pushTarget === input.baseRef) {
		throw new ValidationError(
			`governed delivery cannot push to its own base ref '${input.baseRef}'`,
			{ recoveryHint: "continue with targetBranch + baseCommit instead of existingBranch" },
		);
	}
}

/**
 * Parse the `POST /runs` `delivery` field: absent/null ⇒ `undefined` (standard),
 * else exactly `{ mode: <RunDeliveryMode> }`. Unknown keys or modes are refused.
 */
export function parseDeliveryField(body: Record<string, unknown>): RunDeliveryMode | undefined {
	const value = body.delivery;
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "object" || Array.isArray(value)) {
		throw new ValidationError("field 'delivery' must be a JSON object");
	}
	const obj = value as Record<string, unknown>;
	const extra = Object.keys(obj).filter((k) => k !== "mode");
	if (extra.length > 0) {
		throw new ValidationError(`unknown field(s) in 'delivery': ${extra.join(", ")}`);
	}
	if (!isRunDeliveryMode(obj.mode)) {
		throw new ValidationError(
			`field 'delivery.mode' must be one of: ${RUN_DELIVERY_MODES.join(", ")}`,
		);
	}
	return obj.mode;
}
