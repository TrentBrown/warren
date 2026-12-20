import {
	basicRelayPathState,
	DIRECT_DISPATCH_GRANT_MS,
	DISPATCH_REASONS,
	RELAY_CHECKS,
	RELAY_FRESHNESS_MS,
	RELAY_REASONS,
	RELAY_STATES,
	type RelayPath,
	type RelayReport,
} from "./wire-runtime.ts";

/** Trailing-window options for the `GET /ops/overview` snapshot. */
export const OPS_WINDOWS = ["24h", "7d", "30d"] as const satisfies readonly string[];
export type OpsWindow = (typeof OPS_WINDOWS)[number];

/** Epoch-ms span of each ops-overview window, keyed by the wire token. */
export const OPS_WINDOW_MS: Readonly<Record<OpsWindow, number>> = {
	"24h": 24 * 60 * 60 * 1000,
	"7d": 7 * 24 * 60 * 60 * 1000,
	"30d": 30 * 24 * 60 * 60 * 1000,
};

// Reject unexpected text even in a response from a misconfigured Warren endpoint.
// Only the status subset can reach the CLI export or the console.
export function safeRelayReport(input: unknown, now = Date.now()): RelayReport | undefined {
	const clean = sanitize(input);
	if (!clean || !Number.isSafeInteger(now) || clean.asOf > now) return;
	if (clean.dispatch.allowed && (clean.dispatch.validUntil ?? 0) <= now) return;
	for (const row of clean.paths) expireObservation(row, now);
	return clean;
}

function sanitize(input: unknown): RelayReport | undefined {
	const report = input as RelayReport;
	const timestamp = (n: number | null) =>
		n === null || (Number.isSafeInteger(n) && n > 0 && n < 8640000000000000);
	if (
		!report ||
		!["disabled", "direct", "relay"].includes(report.mode) ||
		!report.asOf ||
		!timestamp(report.asOf) ||
		!Array.isArray(report.paths) ||
		report.paths.length !== Object.keys(RELAY_CHECKS).length
	)
		return;
	const paths: RelayPath[] = [];
	for (const row of report.paths) {
		if (
			!row ||
			typeof row.id !== "string" ||
			!Object.hasOwn(RELAY_CHECKS, row.id) ||
			paths.some((p) => p.id === row.id)
		)
			return;
		const [name, check, action] = RELAY_CHECKS[row.id];
		if (
			row.name !== name ||
			row.check !== check ||
			row.action !== action ||
			!RELAY_STATES.includes(row.state) ||
			![row.checkedAt, row.lastSuccess, row.freshUntil].every(timestamp) ||
			!validObservation(row, report.asOf) ||
			typeof row.scope !== "string" ||
			!/^(?:Account|Direct profile|Relay profile|Not configured|Node [1-9][0-9]{0,3})$/.test(
				row.scope,
			)
		)
			return;
		paths.push({
			id: row.id,
			name,
			check,
			scope: row.scope,
			state: row.state,
			checkedAt: row.checkedAt,
			lastSuccess: row.lastSuccess,
			freshUntil: row.freshUntil,
			reason: row.reason,
			action,
		});
	}
	const d = report.dispatch;
	if (
		!d ||
		typeof d.allowed !== "boolean" ||
		!timestamp(d.validUntil) ||
		!Object.values(DISPATCH_REASONS).some(
			([reason, action]) => reason === d.reason && action === d.action,
		)
	)
		return;
	if (!consistentMode(report) || !consistentPermission(report)) return;
	return {
		mode: report.mode,
		asOf: report.asOf,
		paths,
		dispatch: { allowed: d.allowed, reason: d.reason, action: d.action, validUntil: d.validUntil },
	};
}

function consistentMode({ mode, dispatch: { reason }, paths, asOf }: RelayReport) {
	const { pending, directOpen, rehearsal } = DISPATCH_REASONS;
	if (mode !== "relay") {
		const scope = mode === "direct" ? "Direct profile" : "Not configured";
		if (
			reason !== pending[0] &&
			reason !== DISPATCH_REASONS[mode][0] &&
			!(mode === "direct" && reason === directOpen[0])
		)
			return false;
		return paths.every(
			(row) => row.scope === scope && row.state === basicRelayPathState(mode, row.id),
		);
	}
	if (reason !== rehearsal[0]) return false;
	const worker = paths.find((row) => row.id === "callback");
	if (!worker?.scope.startsWith("Node ") || worker.state !== "unverified") return false;
	if (!consistentTimeline(paths, asOf)) return false;
	return paths.every((row) => {
		const scope =
			row.id === "cloud"
				? "Account"
				: row.id === "fixture" || row.id === "callback"
					? worker.scope
					: "Relay profile";
		return row.state !== "disabled" && row.scope === scope;
	});
}

function connectionHistory(paths: RelayPath[]) {
	let interruption = 0;
	let expiredApi = 0;
	for (const row of paths) {
		if (!row.checkedAt) continue;
		if (row.id !== "cloud" && row.reason === RELAY_REASONS.lost)
			interruption = Math.max(interruption, row.checkedAt);
		if (row.reason === RELAY_REASONS.expired) expiredApi = row.checkedAt;
	}
	return { interruption, expiredApi };
}

// A still-young stale row proves a restart or connection change at least
// that recent. An earlier check cannot still be current across that boundary.
function consistentTimeline(paths: RelayPath[], asOf: number) {
	let { interruption, expiredApi } = connectionHistory(paths);
	let restart = 0;
	// An expired credential hides the last API result, which could itself
	// have been a loss. A transport loss leaves the account independent.
	const possibleLoss = Math.max(interruption, expiredApi);
	for (const row of paths) {
		if (!row.checkedAt || row.state !== "stale" || (row.freshUntil ?? 0) <= asOf) continue;
		if (row.id === "cloud" || row.checkedAt > possibleLoss)
			restart = Math.max(restart, row.checkedAt);
		else interruption = Math.max(interruption, row.checkedAt);
	}
	return paths.every((row) => {
		if (!row.checkedAt || row.state === "stale" || row.reason === RELAY_REASONS.expired)
			return true;
		if (row.checkedAt <= restart) return false;
		if (row.id === "cloud" || row.checkedAt > interruption) return true;
		return row.checkedAt === interruption && row.reason === RELAY_REASONS.lost;
	});
}

function consistentPermission({ mode, dispatch: d, asOf }: RelayReport) {
	if (d.reason !== DISPATCH_REASONS.directOpen[0]) return !d.allowed && d.validUntil === null;
	return (
		mode === "direct" &&
		d.allowed &&
		d.validUntil !== null &&
		d.validUntil > asOf &&
		d.validUntil - asOf <= DIRECT_DISPATCH_GRANT_MS
	);
}

function expireObservation(row: RelayPath, now: number) {
	if (row.freshUntil === null || now < row.freshUntil || row.reason === RELAY_REASONS.expired)
		return;
	row.state = "stale";
	row.reason = RELAY_REASONS.stale;
}

function validHistory({ id, checkedAt, lastSuccess, freshUntil, state }: RelayPath, asOf: number) {
	if (checkedAt === null)
		return lastSuccess === null && freshUntil === null && state !== "healthy" && state !== "stale";
	if (
		checkedAt > asOf ||
		!freshUntil ||
		freshUntil <= checkedAt ||
		freshUntil > checkedAt + RELAY_FRESHNESS_MS
	)
		return false;
	if ((id !== "api" || state !== "healthy") && freshUntil !== checkedAt + RELAY_FRESHNESS_MS)
		return false;
	if (lastSuccess !== null && lastSuccess > checkedAt) return false;
	if (state === "healthy") return lastSuccess === checkedAt && freshUntil > asOf;
	return state === "stale" || state === "failed";
}

function validObservation(row: RelayPath, asOf: number) {
	if (!validHistory(row, asOf)) return false;
	if (row.state !== "failed") return row.reason === RELAY_REASONS[row.state];
	if (row.reason === RELAY_REASONS.expired) return row.id === "api";
	if (row.reason === RELAY_REASONS.inconsistent) return row.checkedAt === null;
	if (row.freshUntil === null || row.freshUntil <= asOf) return false;
	return (
		row.checkedAt !== null &&
		row.lastSuccess !== row.checkedAt &&
		[RELAY_REASONS.failed, RELAY_REASONS.identity, RELAY_REASONS.lost].some(
			(reason) => reason === row.reason,
		)
	);
}

// Consumers must check the enclosing runtime before displaying either configured profile.
export function instanceRelay(
	facts: { runtime?: unknown; relay?: unknown } | null | undefined,
	now: number,
) {
	const report = safeRelayReport(facts?.relay, now);
	if (report?.mode !== "disabled" && facts?.runtime !== "local") return;
	return report;
}
