import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { z } from "zod";
import { ValidationError } from "../../../core/errors.ts";
import {
	DISPATCH_REASONS,
	type DispatchReason,
	RELAY_CHECKS,
	RELAY_REASONS,
	type RelayCheck,
	type RelayPath,
	type RelayReport,
	type RelayState,
} from "../../../core/wire.ts";
import { inputJson, type RelayConfig, scope } from "../profile.ts";

export const freshness = 300000;
const check = z
	.strictObject({
		at: z.int().positive(),
		result: z.enum(["healthy", "failed", "identity", "lost"]),
		lastSuccess: z.int().positive().optional(),
	})
	.refine((v) => v.lastSuccess === undefined || (v.lastSuccess < v.at && v.result !== "healthy"));
const checks = Object.keys(RELAY_CHECKS) as RelayCheck[];
const evidence = z.strictObject({
	scope: z.string().regex(/^[0-9a-f]{64}$/),
	checks: z.partialRecord(z.enum(checks), check),
});
type Evidence = z.infer<typeof evidence>;

function load(config: RelayConfig): Evidence | undefined {
	const fd = openSync(
		`${config.profilePath}.evidence`,
		constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
	);
	try {
		const stat = fstatSync(fd);
		if (
			!stat.isFile() ||
			stat.size > 16384 ||
			(stat.mode & 0o022) !== 0 ||
			(stat.uid !== 0 && stat.uid !== process.getuid?.())
		)
			return;
		const record = evidence.parse(inputJson(readFileSync(fd, "utf8")));
		return record.scope === scope(config.link) ? record : undefined;
	} finally {
		closeSync(fd);
	}
}

function path(
	id: RelayCheck,
	state: RelayState,
	detail: keyof typeof RELAY_REASONS = state,
	observation?: z.infer<typeof check>,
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

export function permission(reason: DispatchReason, validUntil: number | null = null) {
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
): RelayReport {
	const asOf = Date.now();
	return {
		mode,
		asOf,
		paths: checks.map((id) => {
			const state =
				mode === "direct" && (id === "api" || id === "callback") ? "unverified" : "disabled";
			return { ...path(id, state), scope: mode === "direct" ? "Direct profile" : "Not configured" };
		}),
		dispatch: pending
			? permission("pending")
			: allowed
				? permission("directOpen", asOf + 30000)
				: permission(mode),
	};
}

const recovery: RelayCheck[] = ["host", "overlay", "cluster", "relay", "api"];
const required: RelayCheck[] = [...recovery, "preflight"];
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

	private snapshot() {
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
			if (!record) return unavailable(id, missing);
			if (row && row.at > now) return path(id, "failed", "inconsistent");
			return assess(id, row, node, now, started, lostAt, config.expiresAt);
		});
		const ok = (list: RelayCheck[]) =>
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
	report(pending: boolean, consumed: boolean): RelayReport {
		const { asOf, paths, until, reason } = this.snapshot();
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
	requireRecovery() {
		if (!this.snapshot().recoverable)
			throw new ValidationError("Restore the original worker and recheck the connection.");
	}
}

function nodeFor(id: RelayCheck, node: number) {
	return ["preflight", "fixture", "callback"].includes(id) ? node : undefined;
}
function unavailable(id: RelayCheck, missing: boolean) {
	return missing ? path(id, "unconfigured") : path(id, "failed", "inconsistent");
}

function assess(
	id: RelayCheck,
	row: z.infer<typeof check> | undefined,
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
