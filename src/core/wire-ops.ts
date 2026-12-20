import {
	basicRelayPathState,
	DIRECT_DISPATCH_GRANT_MS,
	DISPATCH_REASONS,
	RELAY_ADMISSION_CHECKS,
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
	// Healthy checks and ordinary failures share the same restart, loss and age cutoff.
	const current = paths.filter((row) => !apiOverride(row) && row.state !== "stale");
	const earliest = Math.min(...current.map((row) => row.checkedAt ?? Infinity));
	if (paths.some((row) => provesCutoff(row) && (row.checkedAt ?? 0) >= earliest)) return;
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

function consistentMode({ mode, dispatch: { reason }, paths }: RelayReport) {
	const { pending, directOpen, direct, disabled } = DISPATCH_REASONS;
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
	if (reason === direct[0] || reason === directOpen[0] || reason === disabled[0]) return false;
	if (
		reason !== pending[0] &&
		reason !== DISPATCH_REASONS.consumed[0] &&
		paths.some((p) => p.id === "callback" && p.lastSuccess !== null)
	)
		return false;
	const node = paths.find((row) => row.id === "preflight")?.scope;
	if (!node?.startsWith("Node ")) return false;
	return paths.every((row) => row.state !== "disabled" && scoped(row, node));
}

function consistentPermission({ mode, dispatch: d, asOf, paths }: RelayReport) {
	const open =
		d.reason === DISPATCH_REASONS.allowed[0] || d.reason === DISPATCH_REASONS.directOpen[0];
	if (!open) return !d.allowed && d.validUntil === null;
	const until = d.validUntil;
	if (!d.allowed || !until || until <= asOf) return false;
	if (mode === "direct")
		return d.reason === DISPATCH_REASONS.directOpen[0] && until - asOf <= DIRECT_DISPATCH_GRANT_MS;
	if (mode !== "relay" || d.reason !== DISPATCH_REASONS.allowed[0]) return false;
	return paths.every((row) => supportsGrant(row, until));
}

function scoped(row: RelayPath, node: string) {
	if (["callback", "fixture", "preflight"].includes(row.id)) return row.scope === node;
	return row.scope === (row.id === "cloud" ? "Account" : "Relay profile");
}

function supportsGrant(row: RelayPath, until: number) {
	if (row.id === "cloud") return true;
	if (!RELAY_ADMISSION_CHECKS.includes(row.id))
		return ["unverified", "stale", "healthy"].includes(row.state);
	// validObservation has checked the reason, timestamps and success history.
	return row.state === "healthy" && row.freshUntil !== null && row.freshUntil >= until;
}

// Equal times indicate an API success superseded by connection loss.
// An ordinary failure can only carry a strictly earlier success.
function provesCutoff({ id, reason, state, checkedAt, lastSuccess }: RelayPath) {
	if (state === "stale") return true;
	return id === "api" && reason === RELAY_REASONS.lost && checkedAt === lastSuccess;
}

// API expiry and connection loss can override even an old observation.
function apiOverride(row: RelayPath) {
	return (
		row.id === "api" && (row.reason === RELAY_REASONS.expired || row.reason === RELAY_REASONS.lost)
	);
}

function expireObservation(row: RelayPath, now: number) {
	if (row.freshUntil === null || now < row.freshUntil || apiOverride(row)) return;
	row.state = "stale";
	row.reason = RELAY_REASONS.stale;
}

function validHistory({ checkedAt, lastSuccess, freshUntil, state }: RelayPath, asOf: number) {
	if (checkedAt === null)
		return lastSuccess === null && freshUntil === null && state !== "healthy" && state !== "stale";
	if (checkedAt > asOf || freshUntil !== checkedAt + RELAY_FRESHNESS_MS) return false;
	if (lastSuccess !== null && lastSuccess > checkedAt) return false;
	if (state === "healthy") return lastSuccess === checkedAt && freshUntil > asOf;
	return state === "stale" || state === "failed";
}

function validObservation(row: RelayPath, asOf: number) {
	if (!validHistory(row, asOf)) return false;
	if (row.state !== "failed") return row.reason === RELAY_REASONS[row.state];
	if (apiOverride(row)) return true;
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
