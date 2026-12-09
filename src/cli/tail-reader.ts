/**
 * The polling event reader behind `warren tail` (warren#22, warren#26).
 *
 * It polls `GET /runs/:id/events?since=&limit=` through the SDK's
 * `streamRunEvents` (the bounded read, warren-17c1) rather than holding the
 * server's follow stream open. A run's `seq` is unique and visible in
 * increasing order (warren#26), so reading `seq > cursor` is lossless. Each
 * pass drains pages until a short page, then checks the run state and waits
 * {@link DEFAULT_POLL_INTERVAL_MS}. The pass after the wait that followed the
 * first terminal observation is the last, so a writer's in-flight insert has
 * one interval to commit. Without `follow` it does one drain.
 *
 * Positions use the cursor in `./tail-cursor.ts`.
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
 * for events after the cursor; events a legacy or transitional cursor still
 * skips advance the cursor without being emitted. A full page that did not
 * move the cursor means the server ignored `since`, so it stops rather than
 * loop.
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
		for await (const event of deps.client.streamRunEvents(input.runId, {
			limit: pageSize,
			signal: input.signal,
			...(since !== undefined ? { sinceSeq: since } : {}),
		})) {
			rows += 1;
			const covered = isCovered(cursor, event);
			cursor = advanceCursor(cursor, event);
			if (!covered) yield { event, cursor };
		}
		if (rows < pageSize) return;
		if (sinceForCursor(cursor) === since) {
			throw new Error(`a full page of ${pageSize} events after seq ${since ?? 0} did not advance`);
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
