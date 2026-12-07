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

/** Maximum `label` length, in characters. */
export const COORDINATOR_LABEL_MAX_CHARS = 200;

/** Workers one coordinator may hold; dispatch of the next one is refused (409). */
export const COORDINATOR_WORKER_LIMIT = 500;

/** Version prefix of the `changedSince` cursor. */
export const COORDINATOR_CURSOR_PREFIX = "c1.";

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
}

/** The `GET /coordinators/:id/runs` body. */
export interface CoordinatorRunsView {
	readonly coordinatorId: string;
	/** Every worker, or with `changedSince` the new and changed ones; oldest first. */
	readonly runs: readonly CoordinatorWorker[];
	/** The coordinator's worker count. */
	readonly total: number;
	/** Pass back as `changedSince` to list only what changed after this read. */
	readonly cursor: string;
}
