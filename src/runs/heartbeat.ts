/**
 * A run's heartbeat: the one definition of "recorded progress" that the
 * heartbeat watchdog (warren-285d, `./watchdog.ts`) and the coordinator stall
 * mark (docs/design/coordinators.md, "Attention and waiting") share.
 *
 * The heartbeat is the timestamp of the run's newest persisted event, of any
 * kind or origin (transcript, lifecycle, steer, a GateReeve report), falling
 * back to `startedAt` when no event has been stored yet. The stall mark also
 * covers queued runs, which have no `startedAt`, so it may fall back further
 * to `createdAt`; the watchdog does not (it only scans `running` rows, and a
 * running row without `startedAt` is skipped rather than mis-reaped).
 *
 * Stalled is a warning, like the plan-run merge-stall warning: it never
 * changes a run's state, and a heartbeat that cannot be read is never
 * stalled. The watchdog stays the only path that fails a silent run.
 */

import type { EventRow, RunState } from "../db/schema.ts";

/** The events read the heartbeat needs (`EventsRepo.listTail`). */
export interface HeartbeatEvents {
	listTail(runId: string, limit: number): Promise<EventRow[]>;
}

/** The run fields the heartbeat reads. */
export interface HeartbeatRun {
	readonly id: string;
	/** ISO 8601. */
	readonly startedAt: string | null;
	/** Epoch milliseconds, as on run rows. */
	readonly createdAt?: number | null;
}

export interface HeartbeatOptions {
	/** Fall back to `createdAt` when there is neither an event nor `startedAt`. */
	readonly createdAtFallback?: boolean;
}

/**
 * Milliseconds since the run's heartbeat, or `null` when no anchor can be
 * read (no events and no usable timestamp, or an unparseable one).
 */
export async function heartbeatIdleMs(
	events: HeartbeatEvents,
	run: HeartbeatRun,
	now: Date,
	options: HeartbeatOptions = {},
): Promise<number | null> {
	const tail = await events.listTail(run.id, 1);
	const anchor = tail.length > 0 ? tail[tail.length - 1]?.ts : run.startedAt;
	if (anchor === null || anchor === undefined) {
		const created = options.createdAtFallback === true ? run.createdAt : null;
		return typeof created === "number" && Number.isFinite(created) ? now.getTime() - created : null;
	}
	const anchorMs = Date.parse(anchor);
	if (!Number.isFinite(anchorMs)) return null;
	return now.getTime() - anchorMs;
}

/** The run states that can stall: every state that is not finished. */
const STALLABLE_STATES: ReadonlySet<RunState> = new Set<RunState>(["queued", "running"]);

/**
 * Whether an unfinished run has recorded no progress for `thresholdMs`. An
 * unknown heartbeat (`null`) is not stalled.
 */
export function isStalled(state: RunState, idleMs: number | null, thresholdMs: number): boolean {
	return STALLABLE_STATES.has(state) && idleMs !== null && idleMs >= thresholdMs;
}
