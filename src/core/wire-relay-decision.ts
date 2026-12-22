import type { RelayPath, RelayReport } from "./wire-runtime.ts";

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
export function workerDecision(paths: RelayPath[], d: RelayReport["dispatch"], now: number) {
	const { pending, consumed, workerOpen, evidence, locked, window } = DISPATCH_REASONS;
	const until = relayEvidenceUntil(paths);
	if (d.reason === pending[0] || d.reason === consumed[0]) return true;
	if (d.reason === evidence[0]) return until <= now;
	if (until <= now) return false;
	if (d.reason === workerOpen[0]) return d.validUntil !== null && d.validUntil <= until;
	return d.reason === locked[0] || d.reason === window[0];
}
export function consistentPermission({ mode, dispatch: d, asOf }: RelayReport) {
	const open = mode === "relay" ? DISPATCH_REASONS.workerOpen[0] : DISPATCH_REASONS.directOpen[0];
	if (d.reason !== open) return !d.allowed && d.validUntil === null;
	return (
		d.allowed &&
		d.validUntil !== null &&
		d.validUntil > asOf &&
		d.validUntil - asOf <= DIRECT_DISPATCH_GRANT_MS
	);
}
