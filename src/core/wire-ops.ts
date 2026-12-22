import {
	basicRelayPathState,
	DIRECT_DISPATCH_GRANT_MS,
	DISPATCH_REASONS,
	isRunId,
	RELAY_CHECKS,
	RELAY_REASONS,
	RELAY_STATES,
	type RelayPath,
	type RelayReport,
	validRelayObservation,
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
			!validRelayObservation(row, report.asOf) ||
			typeof row.scope !== "string"
		)
			return;
		const { id, scope, state, checkedAt, lastSuccess, freshUntil, reason } = row;
		const timing = { checkedAt, lastSuccess, freshUntil };
		paths.push({ id, name, check, scope, state, reason, action, ...timing });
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

function consistentMode({ mode, dispatch, paths, asOf }: RelayReport) {
	const { reason } = dispatch;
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
	const readOnly = reason === rehearsal[0];
	if (!readOnly && !workerDecision(paths, dispatch, asOf)) return false;
	const worker = paths.find((row) => row.id === "callback");
	if (
		!worker ||
		!/^Node [1-9][0-9]{0,3}$/.test(worker.scope) ||
		(worker.state !== "unverified" &&
			(readOnly ||
				![DISPATCH_REASONS.pending[0], DISPATCH_REASONS.consumed[0]].some((r) => r === reason) ||
				!["healthy", "stale"].includes(worker.state) ||
				worker.checkedAt !== worker.lastSuccess))
	)
		return false;
	if (!consistentRecord(paths) || !consistentTimeline(paths, asOf)) return false;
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

// A missing or rejected file cannot supply any observations.
function consistentRecord(paths: RelayPath[]) {
	const sources = new Set<string>();
	for (const { id, state, reason } of paths) {
		if (id === "callback" || (id === "cloud" && state === "unconfigured")) continue;
		if (state === "unconfigured") sources.add("missing");
		else sources.add(reason === RELAY_REASONS.inconsistent ? "invalid" : "present");
	}
	return sources.size === 1;
}

function consistentTimeline(paths: RelayPath[], asOf: number) {
	let loss = 0;
	let hidden = 0;
	for (const row of paths) {
		if (!row.checkedAt || row.id === "cloud") continue;
		if (row.reason === RELAY_REASONS.lost) loss = Math.max(loss, row.checkedAt);
		if (row.reason === RELAY_REASONS.expired && row.lastSuccess !== row.checkedAt)
			hidden = row.checkedAt;
	}
	// Credential expiry can mask a failed API read. If it was a loss,
	// every participating path must respect that exact time together.
	return ordered(paths, asOf, loss) || (hidden > loss && ordered(paths, asOf, hidden));
}

function ordered(paths: RelayPath[], asOf: number, interruption: number) {
	let restart = 0;
	for (const row of paths) {
		if (!row.checkedAt || row.state !== "stale" || (row.freshUntil ?? 0) <= asOf) continue;
		if (row.id === "cloud" || row.checkedAt > interruption)
			restart = Math.max(restart, row.checkedAt);
	}
	return paths.every((row) => {
		if (!row.checkedAt || row.state === "stale" || row.reason === RELAY_REASONS.expired)
			return true;
		if (row.checkedAt <= restart) return false;
		if (row.id === "cloud" || row.checkedAt > interruption) return true;
		return row.checkedAt === interruption && row.reason === RELAY_REASONS.lost;
	});
}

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
function workerDecision(paths: RelayPath[], d: RelayReport["dispatch"], now: number) {
	const { pending, consumed, workerOpen, evidence, locked, window } = DISPATCH_REASONS;
	const until = relayEvidenceUntil(paths);
	if (d.reason === pending[0] || d.reason === consumed[0]) return true;
	if (d.reason === evidence[0]) return until <= now;
	if (until <= now) return false;
	if (d.reason === workerOpen[0]) return d.validUntil !== null && d.validUntil <= until;
	return d.reason === locked[0] || d.reason === window[0];
}
function consistentPermission({ mode, dispatch: d, asOf }: RelayReport) {
	const open = mode === "relay" ? DISPATCH_REASONS.workerOpen[0] : DISPATCH_REASONS.directOpen[0];
	if (d.reason !== open) return !d.allowed && d.validUntil === null;
	return (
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

// Only an explicit grant paired with a run in local token mode can be offered.
export function instanceRelay(
	facts:
		| { runtime?: unknown; authMode?: unknown; remoteFixture?: unknown; relay?: unknown }
		| null
		| undefined,
	now: number,
) {
	if (!facts) return;
	const report = safeRelayReport(facts.relay, now);
	if (!report || report.mode === "disabled") return report;
	if (facts.runtime !== "local" || facts.authMode !== "token") return;
	if (report.dispatch.allowed && !isRunId(facts.remoteFixture)) return;
	return report;
}
