/**
 * `waitForCoordinatorChange` (warren#27, docs/design/coordinators.md,
 * "Attention and waiting"): block until any of a coordinator's workers
 * changes, or until the timeout, and return the resume cursor either way.
 *
 * The loop polls `GET /coordinators/:id/runs?changedSince=`. The server
 * decides what a change is (state, PR, attention, open questions, Warren
 * lifecycle events such as a steer) and marks stalled workers itself, so the
 * caller runs no timer of its own beyond this budget.
 *
 * - With `changedSince`, the first read happens at once: a change since that
 *   cursor returns immediately.
 * - Without it, the first read is the baseline and is not returned; the wait
 *   is for the next change after the call.
 * - A transient failure (unreachable server, 5xx) is retried on the same
 *   cadence until the deadline, like `waitForRun`; any other error is thrown.
 * - At the deadline the result has `runs: []`, `timedOut: true` and the last
 *   cursor. If the last read failed (or no read succeeded and there is no
 *   cursor to return), the last transient error is thrown instead, so an
 *   outage is never reported as a quiet window.
 */

import type { CoordinatorRunsView } from "../core/wire-coordinator.ts";
import type { WarrenClient } from "./client.ts";
import { isTransientPollError, sleepWithSignal } from "./client-helpers.ts";
import { listCoordinatorRuns } from "./coordinators.ts";

/** Default poll cadence for {@link waitForCoordinatorChange}. */
export const DEFAULT_COORDINATOR_WAIT_INTERVAL_MS = 5_000;

/** The worker-list body of the change (or of the timeout), plus `timedOut`. */
export interface CoordinatorWaitResult extends CoordinatorRunsView {
	/** True when the budget ran out with no change; `runs` is then empty. */
	readonly timedOut: boolean;
}

export interface WaitForCoordinatorChangeOptions {
	/** Resume from this cursor; absent, the first read is the baseline. */
	readonly changedSince?: string;
	/** Overall budget in ms. */
	readonly timeoutMs: number;
	readonly intervalMs?: number;
	readonly signal?: AbortSignal;
	/** Test seams. */
	readonly now?: () => number;
	readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

type Read = { readonly body: CoordinatorRunsView } | { readonly transient: unknown };

async function read(client: WarrenClient, id: string, cursor: string | null): Promise<Read> {
	try {
		const body = await listCoordinatorRuns(
			client,
			id,
			cursor === null ? {} : { changedSince: cursor },
		);
		return { body };
	} catch (err) {
		if (!isTransientPollError(err)) throw err;
		return { transient: err };
	}
}

/** What the loop knows between reads. */
interface WaitState {
	cursor: string | null;
	/** Without a cursor the first successful read is only the baseline. */
	baseline: boolean;
	total: number;
	lastError: unknown;
}

/** Apply one read; returns the change to report, or `null` to keep waiting. */
function absorb(state: WaitState, attempt: Read): CoordinatorWaitResult | null {
	if (!("body" in attempt)) {
		state.lastError = attempt.transient;
		return null;
	}
	state.lastError = null;
	if (!state.baseline && attempt.body.runs.length > 0) return { ...attempt.body, timedOut: false };
	state.baseline = false;
	state.cursor = attempt.body.cursor;
	state.total = attempt.body.total;
	return null;
}

export async function waitForCoordinatorChange(
	client: WarrenClient,
	id: string,
	options: WaitForCoordinatorChangeOptions,
): Promise<CoordinatorWaitResult> {
	const now = options.now ?? Date.now;
	const sleep = options.sleep ?? sleepWithSignal;
	const interval = options.intervalMs ?? DEFAULT_COORDINATOR_WAIT_INTERVAL_MS;
	const deadline = now() + options.timeoutMs;
	const cursor = options.changedSince ?? null;
	const state: WaitState = { cursor, baseline: cursor === null, total: 0, lastError: null };
	for (;;) {
		if (options.signal?.aborted) throw new DOMException("wait aborted", "AbortError");
		const change = absorb(state, await read(client, id, state.cursor));
		if (change !== null) return change;
		const remaining = deadline - now();
		if (remaining <= 0) break;
		await sleep(Math.min(interval, remaining), options.signal);
	}
	// The last read failed: report the outage, not a quiet window (the cursor
	// is unchanged, so the caller can resume once the server answers).
	if (state.cursor === null || state.lastError !== null) throw state.lastError;
	return {
		coordinatorId: id,
		runs: [],
		total: state.total,
		needsAttention: 0,
		cursor: state.cursor,
		timedOut: true,
	};
}
