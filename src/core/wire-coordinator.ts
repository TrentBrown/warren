/**
 * The coordinator-identity wire vocabulary (docs/design/coordinators.md).
 *
 * A sibling of `./wire.ts`, imported directly rather than re-exported from
 * it: the browser UI has no coordinator surface, and a re-export would pull
 * this module into the UI build's file list. `src/core/` imports only itself.
 *
 * A coordinator is the durable, Warren-minted ID a coordinating session
 * (a terminal Claude Code or Codex session, CI, a T3 manager thread) tags
 * its worker runs with. The later steer work uses the same ID as the
 * sender identity of a steer.
 */

import type { PullRequestLifecycle, RunFailureReason, RunState } from "./wire.ts";
import type { ActorKind } from "./wire-actor.ts";
import type { SteerSummary } from "./wire-steer.ts";

/** Maximum `label` length, in characters. */
export const COORDINATOR_LABEL_MAX_CHARS = 200;

/** Workers one coordinator may hold; dispatch of the next one is refused (409). */
export const COORDINATOR_WORKER_LIMIT = 500;

/** Version prefix of the `changedSince` cursor. */
export const COORDINATOR_CURSOR_PREFIX = "c1.";

/**
 * Why a worker needs a coordinator's (or a human's) attention, in this order
 * (docs/design/coordinators.md, "Attention and waiting"):
 *
 * - `question`: an open question in the questions inbox names the worker
 *   (a GateReeve park arrives as one);
 * - `failed`: the worker failed, for any reason (including the watchdog's
 *   `timed_out`);
 * - `pr_ready`: the worker succeeded and its PR is open, waiting on a merge;
 * - `stalled`: the worker is unfinished and has recorded no run event for
 *   its project's stall threshold.
 */
export const ATTENTION_REASONS = ["question", "failed", "pr_ready", "stalled"] as const;
export type AttentionReason = (typeof ATTENTION_REASONS)[number];

/** Default stall threshold when a project sets no `attention.stallAfterMinutes`. */
export const DEFAULT_STALL_AFTER_MINUTES = 20;

/** One coordinator record (`POST /coordinators`, `GET /coordinators[/:id]`). */
export interface CoordinatorView {
	/** `crd_` plus a 12-character base32 suffix. */
	readonly id: string;
	readonly label: string | null;
	/** ISO 8601. */
	readonly createdAt: string;
	/** The admitted actor kind that created it (`operator` today). */
	readonly createdBy: ActorKind;
}

/** One worker in `GET /coordinators/:id/runs`: a compact run summary. */
export interface CoordinatorWorker {
	readonly id: string;
	readonly agentName: string;
	readonly projectId: string | null;
	readonly state: RunState;
	readonly failureReason: RunFailureReason | null;
	readonly prUrl: string | null;
	readonly prState: PullRequestLifecycle | null;
	readonly branch: string | null;
	readonly costUsd: number | null;
	/** Epoch milliseconds, as on run rows. */
	readonly createdAt: number | null;
	/** ISO 8601, as on run rows. */
	readonly startedAt: string | null;
	readonly endedAt: string | null;
	/** What needs attention, in {@link ATTENTION_REASONS} order; empty when nothing. */
	readonly attention: readonly AttentionReason[];
	/** Every steer of the worker, oldest first (docs/design/steering-authority.md). */
	readonly steers: readonly SteerSummary[];
}

/** The `GET /coordinators/:id/runs` body. */
export interface CoordinatorRunsView {
	readonly coordinatorId: string;
	/** Every worker, or with `changedSince` the new and changed ones; oldest first. */
	readonly runs: readonly CoordinatorWorker[];
	/** The coordinator's worker count. */
	readonly total: number;
	/** How many of the listed `runs` have a non-empty `attention`. */
	readonly needsAttention: number;
	/** Pass back as `changedSince` to list only what changed after this read. */
	readonly cursor: string;
}
