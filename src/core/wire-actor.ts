import type { RelayPath, RelayReport } from "./wire-runtime.ts";

/**
 * Actor vocabulary (warren-3754 / warren-b875), part of the canonical wire
 * home. Re-exported wholesale by `./wire.ts`, so the import path everyone
 * uses stays `src/core/wire.ts`. It lives in its own module for the same
 * reason the inbox and insight vocabularies do: the file-size ratchet on
 * `wire.ts` only goes down.
 *
 * These names cross the wire on `GET /whoami`, which returns
 * `{ identity, capabilities }` (`src/server/handlers/meta.ts`). The server,
 * the SDK (`src/client/types.ts`) and the UI (`src/ui/src/api/types.ts`)
 * re-export them. None of the three may redeclare one, and
 * `bun run check:wire-types` enforces that.
 */

/**
 * What a caller is permitted to do. The gate branches on these, it does not
 * re-derive them from who the caller is (warren-1ff0). Named for the
 * permission, not the holder: a flag says what the surface allows, so a
 * later provider can grant an arbitrary subset without anyone teaching
 * handlers a new identity vocabulary.
 *
 * `RuntimeCapabilities` (`src/runtime/contract.ts`) reads the same way by
 * design and is a different thing. It describes a sandbox, never crosses
 * the HTTP wire, and stays where it is.
 */
export interface ActorCapabilities {
	/** Read the public projection of runs / projects / agents. */
	readonly readPublic: boolean;
	/**
	 * Read operator-only surfaces: diagnostics, the run inbox, cost
	 * rollups, raw agent transcripts, per-project warren-config.
	 */
	readonly readOperator: boolean;
	/** Dispatch runs / plan-runs and steer, pause, cancel them. */
	readonly dispatch: boolean;
	/** Mutate instance-level state: register projects, triggers, config. */
	readonly admin: boolean;
}

/**
 * One capability name, and one arm of the `capabilities` array `GET /whoami`
 * returns. Derived from `ActorCapabilities` rather than re-listed, so a
 * capability added there is automatically a legal route policy and the two
 * vocabularies cannot drift.
 */
export type CapabilityName = keyof ActorCapabilities;

/**
 * Identity discriminant, reported verbatim as `identity` by `GET /whoami`.
 *
 * `operator` is the single-user V1 caller (SECURITY.md) the token provider
 * authorizes. `anonymous` is the credential-less spectator the
 * `WARREN_AUTH=public` provider mints (warren-851b), which holds
 * `readPublic` and nothing else. `run` is a sandbox calling back with its
 * per-run scoped token (warren-57fd): the request gate pins it to a single
 * run's callback surface, not its capability set. Further kinds land with
 * the providers that mint them.
 */
export type ActorKind = "operator" | "anonymous" | "run";

// An authenticated operator still needs a current, run-specific permission.
// These decisions constrain the dispatch capability on external fixtures.
export const DISPATCH_REASONS = {
	disabled: ["External workers are disabled.", "Keep using local dispatch."],
	direct: ["The direct profile controls dispatch.", "Check the direct profile and its grant."],
	pending: [
		"An earlier run needs reconciliation. Its outcome may be uncertain.",
		"Restore the original identity and verify cleanup before another grant.",
	],
	rehearsal: [
		"Relay rehearsal is read-only. Worker dispatch is disabled.",
		"Use local jobs. No connection check enables relay dispatch.",
	],
	workerOpen: ["One synthetic relay worker is authorized.", "Submit the approved fixture once."],
	evidence: ["Required relay evidence is unavailable.", "Recheck isolation and both relay paths."],
	locked: ["No current worker grant.", "Keep admission closed until a new grant is approved."],
	consumed: ["The worker grant was used.", "Inspect the original run and its cleanup."],
	window: ["Insufficient relay lifetime for a worker.", "Renew the link and repeat qualification."],
	directOpen: [
		"The direct profile permits this fixture.",
		"Confirm the direct grant before submitting once.",
	],
} as const;
export type DispatchReason = keyof typeof DISPATCH_REASONS;
export const RELAY_FRESHNESS_MS = 300000;
export const DIRECT_DISPATCH_GRANT_MS = 30000;

// Only the issuer can authorize a specific run. This projection can veto, never infer, a grant.
export function relayEvidenceUntil(paths: RelayPath[]) {
	let deadline = Infinity;
	for (const row of paths) {
		if (row.id === "cloud") continue;
		if (row.id === "callback" || row.id === "fixture") {
			if (row.state === "failed") return 0;
			continue;
		}
		if (row.state !== "healthy" || !row.freshUntil) return 0;
		deadline = Math.min(deadline, row.freshUntil);
	}
	return deadline;
}
export function validRelayWorkerDecision(
	paths: RelayPath[],
	d: RelayReport["dispatch"],
	now: number,
) {
	const { pending, consumed, workerOpen, evidence, locked, window } = DISPATCH_REASONS;
	const until = relayEvidenceUntil(paths);
	if (d.reason === pending[0] || d.reason === consumed[0]) return true;
	if (d.reason === evidence[0]) return until <= now;
	if (until <= now) return false;
	// A shortened healthy API interval reveals an earlier credential deadline.
	// Even a full five minutes would fall short of the twelve-minute job window.
	const api = paths.find((p) => p.id === "api");
	if (api?.checkedAt && api.freshUntil !== api.checkedAt + RELAY_FRESHNESS_MS)
		return d.reason === window[0];
	if (d.reason === workerOpen[0]) return d.validUntil !== null && d.validUntil <= until;
	return d.reason === locked[0] || d.reason === window[0];
}
export function consistentRelayPermission({ mode, dispatch: d, asOf, lastLossAt }: RelayReport) {
	if (lastLossAt !== undefined && (mode !== "relay" || d.reason === DISPATCH_REASONS.rehearsal[0]))
		return false;
	const open = mode === "relay" ? DISPATCH_REASONS.workerOpen[0] : DISPATCH_REASONS.directOpen[0];
	if (d.reason !== open) return !d.allowed && d.validUntil === null;
	return (
		d.allowed &&
		d.validUntil !== null &&
		d.validUntil > asOf &&
		d.validUntil - asOf <= DIRECT_DISPATCH_GRANT_MS
	);
}

export function validRelayCallback(worker: RelayPath, reason: string) {
	const readOnly = reason === DISPATCH_REASONS.rehearsal[0];
	if (
		!/^Node [1-9][0-9]{0,3}$/.test(worker.scope) ||
		(worker.state !== "unverified" &&
			(readOnly ||
				![DISPATCH_REASONS.pending[0], DISPATCH_REASONS.consumed[0]].some((r) => r === reason) ||
				!["healthy", "stale"].includes(worker.state) ||
				worker.checkedAt !== worker.lastSuccess))
	)
		return false;

	return true;
}
