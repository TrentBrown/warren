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

/**
 * Ops-overview window vocabulary (warren-7194). Split out of wire.ts under
 * the file-size budget (the same move as ./wire-inbox.ts) and re-exported
 * there so the canonical import path stays `src/core/wire.ts`.
 */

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
			!validObservation(row, report.asOf) ||
			typeof row.scope !== "string" ||
			!/^(?:Account|Direct profile|Relay profile|Not configured|Node [1-9][0-9]{0,3})$/.test(
				row.scope,
			) ||
			![row.checkedAt, row.lastSuccess, row.freshUntil].every(timestamp)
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
	return paths.every((row) => supportsGrant(row, asOf, until));
}

function scoped(row: RelayPath, node: string) {
	if (["callback", "fixture", "preflight"].includes(row.id)) return row.scope === node;
	return row.scope === (row.id === "cloud" ? "Account" : "Relay profile");
}

function supportsGrant(row: RelayPath, asOf: number, until: number) {
	if (row.id === "cloud") return true;
	if (!RELAY_ADMISSION_CHECKS.includes(row.id))
		return ["unverified", "stale", "healthy"].includes(row.state);
	return (
		row.state === "healthy" &&
		row.reason === RELAY_REASONS.healthy &&
		row.checkedAt !== null &&
		row.checkedAt <= asOf &&
		row.lastSuccess === row.checkedAt &&
		row.freshUntil === row.checkedAt + RELAY_FRESHNESS_MS &&
		row.freshUntil >= until
	);
}

// A diagnostic can expire between polls without changing an independent grant.
// Never elevate a locked decision locally. Only Warren can issue a new one.
function expireObservation(row: RelayPath, now: number) {
	if (row.freshUntil === null || now < row.freshUntil) return;
	if (
		row.id === "api" &&
		(row.reason === RELAY_REASONS.expired || row.reason === RELAY_REASONS.lost)
	)
		return;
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
	if (row.reason === RELAY_REASONS.expired) return row.id === "api";
	if (row.reason === RELAY_REASONS.inconsistent) return row.checkedAt === null;
	if (row.reason === RELAY_REASONS.lost && row.id === "api") return true;
	return (
		row.checkedAt !== null &&
		row.lastSuccess !== row.checkedAt &&
		[RELAY_REASONS.failed, RELAY_REASONS.identity, RELAY_REASONS.lost].some(
			(reason) => reason === row.reason,
		)
	);
}

// In valid JSON each colon outside a string introduces exactly one member.
// Duplicate keys (including escaped spellings) make JSON.parse discard at
// least one member. Never trust a response that lost information this way.
export function parseRelayJson(
	text: string,
	checkNumber?: (value: number, source?: string) => void,
): unknown {
	let members = 0;
	const value = JSON.parse(text, (_key: string, item: unknown, context?: { source?: string }) => {
		if (typeof item === "number") checkNumber?.(item, context?.source);
		if (item && typeof item === "object" && !Array.isArray(item))
			members += Object.keys(item).length;
		return item;
	});
	let quoted = false;
	for (let i = 0; i < text.length; i++) {
		if (quoted && text[i] === "\\") i++;
		else if (text[i] === '"') quoted = !quoted;
		else if (!quoted && text[i] === ":") members--;
	}
	if (members !== 0) throw new Error("ambiguous JSON");
	return value;
}
