import {
	DISPATCH_REASONS,
	RELAY_CHECKS,
	RELAY_REASONS,
	type RelayCheck,
	type RelayReport,
	type RelayState,
} from "../../src/core/wire.ts";

export function healthSamples(now: number) {
	function explanation(id: RelayCheck, state: RelayState) {
		if (state !== "failed") return RELAY_REASONS[state];
		return id === "relay" ? RELAY_REASONS.lost : RELAY_REASONS.identity;
	}
	function sample(
		mode: RelayReport["mode"],
		decision: keyof typeof DISPATCH_REASONS,
		states: Partial<Record<RelayCheck, RelayState>>,
	): RelayReport {
		const [reason, action] = DISPATCH_REASONS[decision];
		const initial = mode === "disabled" ? "disabled" : "unverified";
		return {
			mode,
			asOf: now,
			dispatch: {
				reason,
				action,
				allowed: decision === "allowed",
				validUntil: decision === "allowed" ? now + 90000 : null,
			},
			paths: (Object.keys(RELAY_CHECKS) as RelayCheck[]).map((id) => {
				const [name, check, action] = RELAY_CHECKS[id];
				const state = states[id] ?? initial;
				const checkedAt = timeFor(state, now);
				return {
					id,
					name,
					check,
					scope: mode === "disabled" ? "Not configured" : scopeFor(id),
					state,
					reason: explanation(id, state),
					action,
					checkedAt,
					lastSuccess: state === "failed" ? (id === "callback" ? null : now - 20000) : checkedAt,
					freshUntil: checkedAt ? checkedAt + 300000 : null,
				};
			}),
		};
	}

	const connected = { cloud: "unconfigured", api: "healthy", relay: "healthy" } as const;
	const qualified = {
		...connected,
		host: "healthy",
		cluster: "healthy",
		overlay: "healthy",
		preflight: "healthy",
	} as const;
	const scenarios = [
		sample("disabled", "disabled", {}),
		sample("relay", "evidence", { ...connected, api: "unconfigured", relay: "unconfigured" }),
		sample("relay", "locked", { ...qualified, cloud: "healthy" }),
		sample("relay", "read", qualified),
		sample("relay", "evidence", connected),
		sample("relay", "evidence", { ...qualified, callback: "failed" }),
		sample("relay", "evidence", { ...connected, fixture: "healthy" }),
		sample("relay", "evidence", { ...connected, api: "failed" }),
		sample("relay", "evidence", { ...qualified, host: "stale" }),
		sample("relay", "pending", { ...connected, relay: "failed", api: "stale" }),
		sample("relay", "pending", { ...qualified, callback: "healthy" }),
		sample("relay", "allowed", qualified),
	];

	const badScope = sample("relay", "allowed", qualified);
	for (const row of badScope.paths) if (row.id === "preflight") row.scope = "Node 8";
	const expired = sample("relay", "allowed", qualified);
	expired.asOf = now - 2000;
	expired.dispatch.validUntil = now - 1000;
	const contradictory = sample("relay", "allowed", { ...qualified, fixture: "healthy" });
	for (const row of contradictory.paths)
		if (row.id === "fixture") row.reason = RELAY_REASONS.identity;
	const future = sample("relay", "allowed", { ...qualified, fixture: "stale" });
	for (const row of future.paths) if (row.id === "fixture") row.lastSuccess = now + 5000;
	const optional = sample("relay", "allowed", {
		...qualified,
		cloud: "healthy",
		fixture: "healthy",
	});
	for (const row of optional.paths)
		if (row.id === "cloud" || row.id === "fixture") {
			row.checkedAt = now - 299000;
			row.lastSuccess = row.checkedAt;
			row.freshUntil = now + 1000;
		}
	return {
		optional,
		future,
		expired,
		contradictory,
		scenarios,
		badScope,
		rejected: sample("relay", "allowed", { ...qualified, api: "failed" }),
	};
}

function timeFor(state: RelayState, now: number) {
	if (state === "stale") return now - 400000;
	return ["failed", "healthy"].includes(state) ? now - 10000 : null;
}
function scopeFor(id: RelayCheck) {
	if (["fixture", "callback", "preflight"].includes(id)) return "Node 7";
	return id === "cloud" ? "Account" : "Relay profile";
}
