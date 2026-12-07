/**
 * The bounded-page reader behind `warren tail` (warren#22).
 *
 * It polls `GET /runs/:id/events?since=&limit=` through the SDK's
 * `streamRunEvents` (the bounded read, warren-17c1) rather than holding the
 * server's follow stream open. The follow stream dedupes by `seq` alone and
 * so drops one of two events that share a `seq`, which a steer stamp
 * (`max(seq)+1`) and the agent's next event routinely do; a bounded read
 * returns every stored row (warren#26 tracks the server side). Each pass
 * drains pages until a short page, then checks the run state and waits
 * {@link DEFAULT_POLL_INTERVAL_MS}. The pass after the wait that followed the
 * first terminal observation is the last, so a writer's in-flight insert has
 * one interval to commit. Without `follow` it does one drain.
 *
 * Positions use the cursor in `./tail-cursor.ts`, so ties and late rows
 * inside its window are emitted exactly once.
 */

import type { RunEvent, WarrenClient } from "../client/index.ts";
import { isTerminalRunState } from "../core/wire.ts";
import { advanceCursor, isCovered, sinceForCursor, type TailCursor } from "./tail-cursor.ts";

/** Wait between polls of a live run. */
const DEFAULT_POLL_INTERVAL_MS = 1_000;

/** Events requested per bounded read. */
const DEFAULT_PAGE_SIZE = 200;

/** One emitted event and the cursor that resumes after it. */
export interface Positioned {
	readonly event: RunEvent;
	readonly cursor: TailCursor;
}

/** A full page that held no new event: the window holds more rows than a page. */
class TailPageStallError extends Error {
	readonly code = "tail_page_stall";
}

/** The client calls and test seams the reader needs. */
export interface TailReaderDeps {
	readonly client: WarrenClient;
	/** Override the poll interval (tests). */
	readonly pollIntervalMs?: number;
	/** Override the page size (tests). */
	readonly pageSize?: number;
	/** Abortable sleep (tests). */
	readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

export interface PollInput {
	readonly runId: string;
	readonly follow: boolean;
	readonly start: TailCursor | null;
	readonly signal: AbortSignal;
}

/**
 * Poll the run's events from `start`, yielding each event not yet covered
 * with the cursor after it. Ends after the drain that begins one interval
 * after the run was first seen terminal (or after one drain without
 * `follow`), or when `signal` aborts.
 */
export async function* pollRunEvents(
	deps: TailReaderDeps,
	input: PollInput,
): AsyncGenerator<Positioned, void, void> {
	let cursor = input.start;
	const sleep = deps.sleep ?? abortableSleep;
	const interval = deps.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
	let terminalSeen = false;
	while (!input.signal.aborted) {
		for await (const positioned of drain(deps, input, cursor)) {
			cursor = positioned.cursor;
			yield positioned;
		}
		// The pass that just ran began after the terminal state was seen and
		// one interval had passed, so writers' in-flight inserts are in.
		if (!input.follow || terminalSeen) return;
		terminalSeen = await isRunTerminal(deps.client, input.runId);
		await sleep(interval, input.signal);
	}
}

/**
 * Read pages until a short page, yielding uncovered events. Each page asks
 * for events after the cursor's window bound, so ties and late rows inside
 * the window are re-read and the cursor drops the ones already emitted. A
 * full page with no new event (more rows inside the window than a page
 * holds) stops with an error rather than looping.
 */
async function* drain(
	deps: TailReaderDeps,
	input: PollInput,
	from: TailCursor | null,
): AsyncGenerator<Positioned, void, void> {
	const pageSize = deps.pageSize ?? DEFAULT_PAGE_SIZE;
	let cursor = from;
	while (true) {
		const since = sinceForCursor(cursor);
		let rows = 0;
		let fresh = 0;
		for await (const event of deps.client.streamRunEvents(input.runId, {
			limit: pageSize,
			signal: input.signal,
			...(since !== undefined ? { sinceSeq: since } : {}),
		})) {
			rows += 1;
			if (isCovered(cursor, event)) continue;
			cursor = advanceCursor(cursor, event);
			fresh += 1;
			yield { event, cursor };
		}
		if (rows < pageSize) return;
		if (fresh === 0) {
			throw new TailPageStallError(
				`a full page of ${pageSize} events after seq ${since ?? 0} held no new event: ` +
					"more events sit inside the cursor window than one page holds",
			);
		}
	}
}

async function isRunTerminal(client: WarrenClient, runId: string): Promise<boolean> {
	const run = await client.getRun(runId);
	return isTerminalRunState(run.state);
}

/** Resolve after `ms`, or as soon as `signal` aborts. */
function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		if (signal.aborted) {
			resolve();
			return;
		}
		const timer = setTimeout(done, ms);
		function done(): void {
			clearTimeout(timer);
			signal.removeEventListener("abort", done);
			resolve();
		}
		signal.addEventListener("abort", done, { once: true });
	});
}
