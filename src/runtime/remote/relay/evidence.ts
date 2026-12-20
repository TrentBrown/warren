import { ValidationError } from "../../../core/errors.ts";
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
	RELAY_RECOVERY_CHECKS as recovery,
	RELAY_ADMISSION_CHECKS as required,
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
		allowed: reason === "allowed" || reason === "directOpen",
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

type CallbackWindow = { since: number; through: number };

// A retained success must also fall within the authenticated worker's lifetime.
function validCallback(row: Observation | undefined, worker?: CallbackWindow) {
	const success = row?.result === "healthy" ? row.at : row?.lastSuccess;
	if (success === undefined) return true;
	return !!worker && worker.since <= success && success <= worker.through;
}

export class RelayGate {
	private lostAt = 0;
	private readonly started: number;
	constructor(
		private readonly config: RelayConfig,
		private readonly now = Date.now,
	) {
		this.started = now();
	}
	lost() {
		this.lostAt = this.now();
	}

	private snapshot(worker?: CallbackWindow) {
		const { config, started, lostAt } = this;
		const now = this.now();
		let record: Evidence | undefined;
		let missing = false;
		try {
			record = load(config);
		} catch (error) {
			missing = (error as NodeJS.ErrnoException).code === "ENOENT";
		}
		const paths = checks.map((id) => {
			const node = nodeFor(id, config.node);
			const row = record?.checks[id];
			if (id === "cloud" && !config.cloud) return path(id, "unconfigured");
			if (!record && missing) return path(id, "unconfigured", "unconfigured", undefined, node);
			if (id === "callback" && !validCallback(row, worker))
				return path(id, "failed", "inconsistent", undefined, node);
			if (!record || (row && row.at > now))
				return path(id, "failed", "inconsistent", undefined, node);
			return assess(id, row, node, now, started, lostAt, config.expiresAt);
		});
		const ok = (list: readonly RelayCheck[]) =>
			paths.every((row) => !list.includes(row.id) || row.state === "healthy");
		const until = Math.min(
			config.expiresAt,
			...paths.filter((row) => required.includes(row.id)).map((row) => row.freshUntil ?? 0),
		);
		const failure = paths.some(
			(row) => (row.id === "fixture" || row.id === "callback") && row.state === "failed",
		);
		const reason: DispatchReason =
			!ok(required) || failure
				? "evidence"
				: config.access !== "fixture"
					? "read"
					: !config.admit
						? "locked"
						: "allowed";
		return {
			asOf: now,
			paths,
			until,
			reason,
			recoverable: ok(recovery) && config.access === "fixture",
		};
	}
	report(pending: boolean, consumed: boolean, worker?: CallbackWindow): RelayReport {
		const { asOf, paths, until, reason } = this.snapshot(consumed ? worker : undefined);
		const decision = pending ? "pending" : consumed ? "consumed" : reason;
		return {
			mode: "relay",
			asOf,
			paths,
			dispatch: permission(decision, decision === "allowed" ? until : null),
		};
	}
	deadline() {
		const current = this.snapshot();
		if (current.reason !== "allowed")
			throw new ValidationError("Remote dispatch is locked. Check relay evidence and grant.");
		return current.until;
	}
	canRecover() {
		return this.snapshot().recoverable;
	}
	requireRecovery() {
		if (!this.canRecover())
			throw new ValidationError("Restore the original worker and recheck the connection.");
	}
}

function nodeFor(id: RelayCheck, node: number) {
	return ["preflight", "fixture", "callback"].includes(id) ? node : undefined;
}

function assess(
	id: RelayCheck,
	row: Observation | undefined,
	node: number | undefined,
	now: number,
	started: number,
	lostAt: number,
	expiresAt: number,
) {
	if (id === "api" && expiresAt <= now) return path(id, "failed", "expired", row);
	if (id === "api" && lostAt && (!row || row.at <= lostAt)) return path(id, "failed", "lost", row);
	if (!row) return path(id, "unverified", "unverified", undefined, node);
	if (row.at < started || row.at <= lostAt || now >= row.at + freshness)
		return path(id, "stale", "stale", row, node);
	if (row.result !== "healthy") return path(id, "failed", row.result, row, node);
	return path(id, "healthy", "healthy", row, node);
}
