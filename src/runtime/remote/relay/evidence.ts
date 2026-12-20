import {
	basicRelayPathState,
	DIRECT_DISPATCH_GRANT_MS,
	DISPATCH_REASONS,
	type DispatchReason,
	RELAY_FRESHNESS_MS as freshness,
	RELAY_CHECKS,
	RELAY_REASONS,
	type RelayCheck,
	type RelayPath,
	type RelayReport,
	type RelayState,
} from "../../../core/wire.ts";
import type { RelayConfig } from "../profile.ts";
import { checks, type Evidence, load, type Observation } from "./record.ts";

function path(
	id: RelayCheck,
	state: RelayState,
	detail: keyof typeof RELAY_REASONS = state,
	observation?: Observation,
	node?: number,
): RelayPath {
	const [name, what, action] = RELAY_CHECKS[id];
	const checkedAt = observation?.at ?? null;
	const scope = id === "cloud" ? "Account" : node === undefined ? "Relay profile" : `Node ${node}`;
	return {
		id,
		name,
		check: what,
		scope,
		state,
		checkedAt,
		lastSuccess: observation?.result === "healthy" ? checkedAt : (observation?.lastSuccess ?? null),
		freshUntil: checkedAt === null ? null : checkedAt + freshness,
		reason: RELAY_REASONS[detail],
		action,
	};
}

function permission(reason: DispatchReason, validUntil: number | null = null) {
	const [why, action] = DISPATCH_REASONS[reason];
	return {
		allowed: reason === "directOpen",
		reason: why,
		action,
		validUntil,
	};
}
export function basicReport(
	mode: "disabled" | "direct",
	pending: boolean,
	allowed = false,
	asOf = Date.now(),
): RelayReport {
	return {
		mode,
		asOf,
		paths: checks.map((id) => {
			const state = basicRelayPathState(mode, id);
			return { ...path(id, state), scope: mode === "direct" ? "Direct profile" : "Not configured" };
		}),
		dispatch: pending
			? permission("pending")
			: allowed
				? permission("directOpen", asOf + DIRECT_DISPATCH_GRANT_MS)
				: permission(mode),
	};
}

// Read the protected file afresh on every request. There is no admission
// decision here and no callback can write to the evidence file.
export function rehearsalStatus(config: RelayConfig, now = Date.now) {
	const started = now();
	return (): RelayReport => {
		let record: Evidence | undefined;
		let missing = false;
		try {
			record = load(config);
		} catch (error) {
			missing = (error as NodeJS.ErrnoException).code === "ENOENT";
		}
		const asOf = now();
		const rows = Object.values(record?.checks ?? {});
		if (rows.some((row) => row.at > asOf)) record = undefined;
		// A confirmed loss invalidates earlier checks across the relay. The
		// independent cloud account does not participate in that connection.
		const cutoff = Math.max(
			0,
			...Object.entries(record?.checks ?? {}).map(([id, row]) => {
				return id !== "cloud" && row.result === "lost" ? row.at : 0;
			}),
		);
		const paths = checks.map((id) => {
			const node = observationNode(id, config.node);
			if (id === "callback") return path(id, "unverified", "unverified", undefined, node);
			if (id === "cloud" && !config.cloud) return path(id, "unconfigured");
			if (!record) {
				return missing
					? path(id, "unconfigured", "unconfigured", undefined, node)
					: path(id, "failed", "inconsistent", undefined, node);
			}
			return observed(id, node, record.checks[id], config.expiresAt, started, asOf, cutoff);
		});
		return { mode: "relay", asOf, paths, dispatch: permission("rehearsal") };
	};
}

function observed(
	id: Exclude<RelayCheck, "callback">,
	node: number | undefined,
	row: Observation | undefined,
	expiresAt: number,
	started: number,
	asOf: number,
	cutoff: number,
) {
	if (id === "api" && expiresAt <= asOf) return path(id, "failed", "expired", row);
	if (!row) return path(id, "unverified", "unverified", undefined, node);
	if (
		row.at < started ||
		asOf >= row.at + freshness ||
		(id !== "cloud" && (row.at < cutoff || (row.at === cutoff && row.result !== "lost")))
	)
		return path(id, "stale", "stale", row, node);
	if (row.result !== "healthy") return path(id, "failed", row.result, row, node);
	const healthy = path(id, "healthy", "healthy", row, node);
	if (id === "api") healthy.freshUntil = Math.min(row.at + freshness, expiresAt);
	return healthy;
}

function observationNode(id: RelayCheck, node: number) {
	return id === "fixture" || id === "callback" ? node : undefined;
}
