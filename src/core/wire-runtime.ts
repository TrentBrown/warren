/**
 * The runtime and external worker wire vocabulary (warren-c4be, warren-c80e phase 1 item 4).
 *
 * Split out of `./wire.ts` for the same reason as the actor, inbox and
 * insight modules: the home sits at its file-size budget, and this seam
 * needed one more name. `wire.ts` re-exports the whole module, so the
 * canonical import path stays `src/core/wire.ts` and `check:wire-types`
 * still derives these names (it follows `export *` chains, warren-3754).
 */

/**
 * The burrow/pod runtime ids warren can dispatch an agent onto
 * (warren-c4be). Canonical here because two independent surfaces need the
 * same vocabulary: the per-project `.warren/config.yaml` runtime override
 * (`src/warren-config/schema.ts`, which zod-enforces it) and the agent
 * registry (`src/registry/schema.ts`, which resolves an agent's
 * `frontmatter.runtime` at registration and at dispatch).
 *
 * Before this lived here, only the config half validated. An agent row
 * carrying an unknown runtime id sailed through registration and died
 * sandbox-side at dispatch, past every 4xx boundary: the warren-ebca
 * incident class (the planner agent pinned no runtime, burrow looked up
 * "planner" in its built-in runtime table, and the run died before agent
 * boot). Validating the id where agents enter the system turns that into a
 * typed 422 that names the known ids.
 */
export const KNOWN_RUNTIME_IDS = ["claude-code", "pi"] as const;
export type RuntimeId = (typeof KNOWN_RUNTIME_IDS)[number];

/** Membership predicate for {@link KNOWN_RUNTIME_IDS}. */
export function isKnownRuntimeId(value: unknown): value is RuntimeId {
	return typeof value === "string" && (KNOWN_RUNTIME_IDS as readonly string[]).includes(value);
}

/**
 * A runtime id that has passed validation: either a {@link KNOWN_RUNTIME_IDS}
 * member or an operator-declared extension from `WARREN_EXTRA_RUNTIME_IDS`
 * (`src/registry/schema.ts`). Widens to `string` because the extension list
 * is only known at run time.
 *
 * The widening is why this alias exists instead of `RuntimeId` at the
 * dispatch seam: `RunSpec.runtimeId` and the two k8s entrypoints must still
 * carry `stub-shell` and whatever else an operator declares. What the alias
 * buys is a name the reader can follow back to this file, and a target for
 * `check:runtime-ids`, which is where the actual enforcement lives: the
 * literals themselves may not be written outside the adapter registry.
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
		"Check return traffic and the original worker identity.",
	],
	fixture: [
		"Disposable callback",
		"Diagnostic return only",
		"Verify the disposable return path on the selected node.",
	],
	preflight: [
		"Worker path preflight",
		"Equivalent worker return path",
		"Independently qualify the worker path on this node.",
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
	lost: "The connection was interrupted. The worker may still exist.",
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
	consumed: ["This grant was already used.", "Inspect the existing run. Do not resubmit it."],
	locked: [
		"No explicit dispatch grant is open.",
		"Keep admission locked until separately approved.",
	],
	evidence: [
		"Required checks are incomplete or no longer current.",
		"Review the affected checks and obtain fresh evidence.",
	],
	read: ["The API identity is read-only.", "Keep admission locked during a read-only rehearsal."],
	directOpen: [
		"The direct profile permits this fixture.",
		"Confirm the direct grant before submitting once.",
	],
	allowed: [
		"The unused grant and required checks are current.",
		"Confirm the approved fixture before submitting once.",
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
export const RELAY_RECOVERY_CHECKS: readonly RelayCheck[] = [
	"host",
	"overlay",
	"cluster",
	"relay",
	"api",
];
export const RELAY_ADMISSION_CHECKS: readonly RelayCheck[] = [
	...RELAY_RECOVERY_CHECKS,
	"preflight",
];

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
