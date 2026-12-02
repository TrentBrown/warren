/**
 * The governed-delivery wire vocabulary.
 *
 * It sits in a sibling module of `./wire.ts`, which re-exports the whole
 * module, because that home is at its file-size budget. The canonical import
 * path stays `src/core/wire.ts`.
 *
 * A run dispatched with `delivery: { mode: "governed" }` pushes nothing at
 * reap unless an operator authorized ONE exact commit to the run's pinned
 * branch while the agent was still live. The authorization arrives through
 * `POST /runs/:id/delivery-authorization`. Reap then pushes
 * `<commit>:refs/heads/<branch>`, never HEAD, and only when the run ends
 * succeeded and was not cancelled. See `docs/design/governed-delivery.md`.
 */

/** How reap delivers a run's work; fixed at dispatch. `standard` is the historical HEAD push. */
export const RUN_DELIVERY_MODES = ["standard", "governed"] as const;
export type RunDeliveryMode = (typeof RUN_DELIVERY_MODES)[number];

/** Membership predicate for {@link RUN_DELIVERY_MODES}. */
export function isRunDeliveryMode(value: unknown): value is RunDeliveryMode {
	return typeof value === "string" && (RUN_DELIVERY_MODES as readonly string[]).includes(value);
}

/** What reap did with a governed run's authorized commit. */
export const RUN_DELIVERY_OUTCOMES = ["delivered", "withheld", "failed"] as const;
export type RunDeliveryOutcome = (typeof RUN_DELIVERY_OUTCOMES)[number];

/** Why a governed run's delivery was withheld (nothing was pushed). */
export const RUN_DELIVERY_WITHHELD_REASONS = [
	"no_authorization",
	"cancelled",
	"run_failed",
	"never_started",
	"spawn_failed",
	"branch_mismatch",
] as const;
export type RunDeliveryWithheldReason = (typeof RUN_DELIVERY_WITHHELD_REASONS)[number];

const FULL_COMMIT_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** A full, lowercase SHA-1 (40) or SHA-256 (64) object name. Abbreviations are refused. */
export function isRunDeliveryCommitSha(value: unknown): value is string {
	return typeof value === "string" && FULL_COMMIT_SHA.test(value);
}

/**
 * The stored operator authorization of a governed run: exactly one commit to
 * exactly the run's branch.
 * `expectedRemoteSha`: absent ⇒ no lease, the remote enforces fast-forward;
 * `null` ⇒ the branch must not exist yet; a SHA ⇒ the remote branch must
 * still be at it (and it must be an ancestor of `commit`).
 */
export interface RunDeliveryAuthorization {
	readonly commit: string;
	readonly branch: string;
	readonly openPr: boolean;
	readonly expectedRemoteSha?: string | null;
	/** ISO-8601 instant warren stored it. */
	readonly authorizedAt: string;
}

/** The reap-time delivery evidence persisted on a governed run. */
export interface RunDeliveryResult {
	readonly outcome: RunDeliveryOutcome;
	/** Set iff `outcome === "withheld"`. */
	readonly reason?: RunDeliveryWithheldReason;
	/** The authorized commit (null when nothing was authorized). */
	readonly commit: string | null;
	readonly branch: string | null;
	/** Tree of `commit` as read in the workspace; null when unread. */
	readonly tree: string | null;
	/** Workspace HEAD at finalize: drift evidence; null when unread. */
	readonly headAtFinalize: string | null;
	readonly headMatchesCommit: boolean;
	readonly expectedRemoteSha?: string | null;
	/** True when the push failed but the remote branch already held `commit`. */
	readonly replayed?: boolean;
	/** Failure detail when `outcome === "failed"`. */
	readonly error?: string;
	/** ISO-8601 instant reap recorded it. */
	readonly at: string;
}
