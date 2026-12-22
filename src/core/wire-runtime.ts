/**
 * Runtime and worker wire vocabulary, re-exported by wire.ts (warren-c4be, warren-c80e).
 * Keep built-in runtime IDs shared between project config and the agent registry.
 * Both must reject unknown IDs before dispatch (warren-ebca).
 */
export const KNOWN_RUNTIME_IDS = ["claude-code", "pi"] as const;
export type RuntimeId = (typeof KNOWN_RUNTIME_IDS)[number];

/** Membership predicate for {@link KNOWN_RUNTIME_IDS}. */
export function isKnownRuntimeId(value: unknown): value is RuntimeId {
	return typeof value === "string" && (KNOWN_RUNTIME_IDS as readonly string[]).includes(value);
}

/**
 * The registry also accepts operator extensions from WARREN_EXTRA_RUNTIME_IDS.
 * RunSpec and both Kubernetes entrypoints support these at runtime. Keep
 * built-in literals in the adapter registry as enforced by check:runtime-ids.
 */
export type AcceptedRuntimeId = RuntimeId | string;

/** Explicit placement on POST /runs. An omitted choice keeps the boot provider. */
export const RUN_PLACEMENT = { local: "local", kubernetes: "kubernetes" } as const;

// Invalidation hints for projectless fixtures, separate from local lifecycle hooks.
export const RUN_WORKER_NOTIFICATION = {
	state: "worker_state",
	removed: "worker_removed",
} as const;

// Recorded external worker status shared by Warren, doctor and the console.
export const RELAY_CHECKS = {
	cloud: ["UpCloud account", "Optional account access", "Check the optional account separately."],
	relay: [
		"Relay session",
		"Pinned SSH session",
		"Verify the peer and host key, then recheck both paths.",
	],
	api: [
		"Kubernetes API",
		"Authenticated named read",
		"Check the API identity, certificate and named read.",
	],
	callback: [
		"Worker callback",
		"Authenticated worker return",
		"A disposable return cannot verify a worker.",
	],
	fixture: [
		"Disposable callback",
		"Diagnostic return only",
		"Verify the disposable return path on the selected node.",
	],
	host: [
		"Host isolation",
		"Service and network separation",
		"Verify service identities, roots and network restrictions.",
	],
	overlay: [
		"Overlay policy",
		"Peer and direction restrictions",
		"Verify peer ownership and effective overlay grants.",
	],
	cluster: [
		"Cluster policy",
		"Workload and network restrictions",
		"Verify admission, identity and effective cluster policy.",
	],
} as const;
export type RelayCheck = keyof typeof RELAY_CHECKS;
export const RELAY_STATES = [
	"disabled",
	"unconfigured",
	"unverified",
	"stale",
	"healthy",
	"failed",
] as const;
export type RelayState = (typeof RELAY_STATES)[number];
export const RELAY_REASONS = {
	disabled: "This path is disabled.",
	unconfigured: "No configuration is available.",
	unverified: "No check is recorded for this path.",
	stale: "The check expired or predates a restart or connection change.",
	healthy: "The recorded check passed.",
	failed: "The recorded check failed.",
	identity: "The expected identity was refused.",
	lost: "The connection was interrupted. Verify the session before checking again.",
	inconsistent: "The evidence is invalid or belongs to another configuration.",
	expired: "The API identity has expired.",
};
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
export interface RelayPath {
	id: RelayCheck;
	name: string;
	check: string;
	scope: string;
	state: RelayState;
	checkedAt: number | null;
	lastSuccess: number | null;
	freshUntil: number | null;
	reason: string;
	action: string;
}
export interface RelayReport {
	mode: "disabled" | "direct" | "relay";
	asOf: number;
	paths: RelayPath[];
	dispatch: { allowed: boolean; reason: string; action: string; validUntil: number | null };
}

// Direct and disabled status comes from configuration alone, without relay observations.
export function basicRelayPathState(mode: "direct" | "disabled", id: RelayCheck) {
	return mode === "direct" && (id === "api" || id === "callback") ? "unverified" : "disabled";
}

export const DIRECT_DISPATCH_GRANT_MS = 30000;
export const RELAY_FRESHNESS_MS = 300000;

function validHistory({ id, checkedAt, lastSuccess, freshUntil, state }: RelayPath, asOf: number) {
	if (checkedAt === null)
		return lastSuccess === null && freshUntil === null && state !== "healthy" && state !== "stale";
	const deadline = checkedAt + RELAY_FRESHNESS_MS;
	if (checkedAt > asOf || !freshUntil || freshUntil <= checkedAt || freshUntil > deadline)
		return false;
	if (freshUntil !== deadline && !(id === "api" && state === "healthy")) return false;
	if (lastSuccess !== null && lastSuccess > checkedAt) return false;
	if (state === "healthy") return lastSuccess === checkedAt && freshUntil > asOf;
	return state === "stale" || state === "failed";
}

// Validate a single observation before comparing it with other paths.
export function validRelayObservation(row: RelayPath, asOf: number) {
	if (!validHistory(row, asOf)) return false;
	if (row.state !== "failed") return row.reason === RELAY_REASONS[row.state];
	if (row.reason === RELAY_REASONS.expired) return row.id === "api";
	if (row.reason === RELAY_REASONS.inconsistent) return row.checkedAt === null;
	if (row.freshUntil === null || row.freshUntil <= asOf) return false;
	if (row.checkedAt === null || row.lastSuccess === row.checkedAt) return false;
	const { failed, identity, lost } = RELAY_REASONS;
	return row.reason === failed || row.reason === identity || row.reason === lost;
}

// Run IDs share Warren's standard base32 suffix. Keep the wire format
// independent of the generator so the console can validate an external ID.
export const RUN_ID_FORMAT = {
	prefix: "run",
	alphabet: "0123456789abcdefghjkmnpqrstvwxyz",
	suffixLength: 12,
} as const;

const runIdPattern = new RegExp(
	`^${RUN_ID_FORMAT.prefix}_[${RUN_ID_FORMAT.alphabet}]{${RUN_ID_FORMAT.suffixLength}}$`,
);
export function isRunId(value: unknown): value is string {
	return typeof value === "string" && runIdPattern.test(value);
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
