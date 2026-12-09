/**
 * The lossless follow half of `tailRunEvents` (warren#26), plus the per-run
 * ordering primitives the plan-run tail shares.
 *
 * `EventsRepo.append` gives every row of a run a unique `seq`, and rows become
 * visible in increasing `seq` order. So "every row with `seq > last`, read
 * from the table" is the complete set a follower has not yet yielded. The
 * broker only says *when* to look:
 *
 *   - a live row at `last + 1` is yielded directly;
 *   - a live row further ahead means rows in between were stored but not (yet)
 *     published to this subscriber, so the table is read from `last`;
 *   - a live row at or below `last` is a duplicate;
 *   - with no live row for `idlePollMs`, the table is read anyway, because
 *     some writers never publish;
 *   - when the live phase ends (broker close or terminal backstop), the table
 *     is read once more. A caller abort ends without that drain.
 *
 * Every table read pages in chunks of at most `snapshotLimit` rows.
 */

import type { EventsRepo } from "../db/repos/events.ts";
import type { EventRow } from "../db/schema.ts";
import type { TailRunEventsInput } from "./events.ts";

/** Default idle poll for a live follow (warren#26): the terminal-backstop cadence. */
export const DEFAULT_IDLE_POLL_MS = 1000;

/** Default interval for the terminal backstop poll (warren-7bff). */
export const DEFAULT_TERMINAL_POLL_MS = 1000;

/**
 * Default snapshot page size (warren-2a8b). Anonymous event replays must
 * not materialize an entire run transcript per connection — the pod runs
 * a single replica under a 1Gi limit, so a handful of concurrent replays
 * of a long run could OOM-kill it. Clients page beyond the bound with
 * `?since`.
 */
export const DEFAULT_SNAPSHOT_PAGE_LIMIT = 5000;

/** Where a per-run reader stands: the run, the table, the page size. */
export interface RunReader {
	readonly runId: string;
	readonly events: Pick<EventsRepo, "listByRun">;
	readonly pageLimit: number;
}

/**
 * Yield every stored row of the run with `seq > last`, in `seq` order, in
 * pages of at most `pageLimit`. Returns the new high-water mark.
 */
export async function* catchUpRun(
	reader: RunReader,
	last: number,
): AsyncGenerator<EventRow, number, void> {
	let mark = last;
	while (true) {
		const page = await reader.events.listByRun(reader.runId, {
			sinceSeq: mark,
			limit: reader.pageLimit,
		});
		for (const row of page) {
			if (row.sandboxEventSeq <= mark) continue;
			yield row;
			mark = row.sandboxEventSeq;
		}
		if (page.length < reader.pageLimit) return mark;
	}
}

/**
 * Place one live (broker) row: yield it directly when it is the next row,
 * read the gap from the table when it is further ahead, drop it when it is a
 * duplicate. Returns the new high-water mark.
 */
export async function* placeLiveRow(
	reader: RunReader,
	row: EventRow,
	last: number,
): AsyncGenerator<EventRow, number, void> {
	if (row.sandboxEventSeq <= last) return last;
	if (row.sandboxEventSeq === last + 1) {
		yield row;
		return row.sandboxEventSeq;
	}
	return yield* catchUpRun(reader, last);
}

const IDLE = Symbol("idle");

/** A one-shot timer promise that can be cancelled. */
function idleTimer(ms: number): { readonly fired: Promise<typeof IDLE>; cancel(): void } {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const fired = new Promise<typeof IDLE>((resolve) => {
		timer = setTimeout(() => resolve(IDLE), ms);
	});
	return { fired, cancel: () => clearTimeout(timer) };
}

/**
 * The live phase: place broker rows, and read the table after `idlePollMs`
 * without one. Returns the high-water mark when the subscription ends.
 */
async function* followLive(
	reader: RunReader,
	live: AsyncGenerator<EventRow, void, void>,
	last: number,
	idlePollMs: number,
): AsyncGenerator<EventRow, number, void> {
	let mark = last;
	let pending = live.next();
	while (true) {
		const timer = idleTimer(idlePollMs);
		const next = await Promise.race([pending, timer.fired]);
		timer.cancel();
		if (next === IDLE) {
			mark = yield* catchUpRun(reader, mark);
			continue;
		}
		if (next.done === true) return mark;
		pending = live.next();
		mark = yield* placeLiveRow(reader, next.value, mark);
	}
}

/**
 * Replay the run's history after `sinceSeq`, live-tail the broker, and — when
 * a terminal probe is wired — end promptly once the run finishes even if no
 * bridge remains to `broker.close` it.
 */
export async function* followRunEvents(
	input: TailRunEventsInput,
	sinceSeq: number,
): AsyncGenerator<EventRow, void, void> {
	const { runId, repos, broker, signal } = input;
	const reader: RunReader = {
		runId,
		events: repos.events,
		pageLimit: input.snapshotLimit ?? DEFAULT_SNAPSHOT_PAGE_LIMIT,
	};

	// Linked abort for the subscription: fires when the caller's signal
	// aborts OR when the terminal backstop trips (or the tail is closed).
	// Waking the subscription this way is what lets `live.return()` in the
	// finally settle — a generator parked in the subscription's notify-await
	// cannot be interrupted by `.return()` alone.
	const subCtrl = new AbortController();
	const onCallerAbort = (): void => subCtrl.abort();
	if (signal !== undefined) {
		if (signal.aborted) subCtrl.abort();
		else signal.addEventListener("abort", onCallerAbort, { once: true });
	}
	// Subscribe BEFORE reading history, so a row stored in between is either
	// in the history read or published to us.
	const live = broker.subscribe(runId, { signal: subCtrl.signal });
	const backstop =
		input.terminal !== undefined
			? startTerminalBackstop(input.terminal, () => subCtrl.abort())
			: null;

	try {
		let last = yield* catchUpRun(reader, sinceSeq);
		last = yield* followLive(reader, live, last, input.idlePollMs ?? DEFAULT_IDLE_POLL_MS);
		// Broker close or the terminal backstop ended the live phase: rows
		// stored after the last publish (or never published) are still in
		// the table. A caller abort ends without the drain.
		if (signal?.aborted !== true) yield* catchUpRun(reader, last);
	} finally {
		if (backstop !== null) clearInterval(backstop.timer);
		signal?.removeEventListener("abort", onCallerAbort);
		subCtrl.abort();
		await live.return(undefined).catch(() => {});
	}
}

interface TerminalBackstop {
	readonly timer: ReturnType<typeof setInterval>;
}

/**
 * Poll `probe.isTerminal` (once immediately, then every `pollMs`) and fire
 * `onTerminal` on the first `true`. Read failures are transient — the tail
 * keeps following and the next tick retries.
 */
function startTerminalBackstop(
	probe: { isTerminal: () => Promise<boolean>; pollMs?: number },
	onTerminal: () => void,
): TerminalBackstop {
	const check = (): void => {
		probe
			.isTerminal()
			.then((terminal) => {
				if (terminal) onTerminal();
			})
			.catch(() => {});
	};
	check();
	return { timer: setInterval(check, probe.pollMs ?? DEFAULT_TERMINAL_POLL_MS) };
}
