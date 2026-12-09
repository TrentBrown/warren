/**
 * Plan-run event tail (warren-e240 / pl-882c step 8; lossless warren#26).
 *
 * Moved out of `src/server/handlers/plan-runs.ts`. Tail the union of every
 * plan-run child's events: each known child's history first (child order,
 * then `seq` order), then live arrivals from `broker.subscribe(runId)` for
 * each child. Newly dispatched children are picked up by a polling watcher,
 * so a stream opened before child 2 lands still sees its events without a
 * reconnect.
 *
 * Per child, rows go through the same ordering as the single-run follow
 * (`../runs/events-follow.ts`): `seq` is unique per run and visible in
 * order, so the table read after the last yielded `seq` is the source of
 * truth and the broker only says when to read. Concretely:
 *
 *   - every known child is subscribed BEFORE its history is read;
 *   - a live row is yielded directly, filled from the table when it skips
 *     ahead, or dropped as a duplicate;
 *   - a child the watcher discovers is replayed from the table at once, so a
 *     child that started and finished between two ticks is not lost;
 *   - every watcher tick reads each child's table after its last yielded
 *     `seq`, so rows from writers that never publish still arrive.
 */

import type { Repos } from "../db/repos/index.ts";
import type { EventRow } from "../db/schema.ts";
import {
	catchUpRun,
	DEFAULT_SNAPSHOT_PAGE_LIMIT,
	placeLiveRow,
	type RunReader,
} from "../runs/events-follow.ts";
import type { RunEventBroker } from "../runs/index.ts";

export interface TailPlanRunEventsInput {
	readonly planRunId: string;
	readonly repos: Repos;
	readonly broker: RunEventBroker;
	readonly follow: boolean;
	readonly signal: AbortSignal;
	/** Watcher interval: child discovery and the per-child table read. Default 2 s. */
	readonly watchIntervalMs?: number;
}

export type PlanRunEventRow = EventRow;

const WATCHER_INTERVAL_MS = 2_000;

/** One unit of work for the tail loop: a live row, or a table read for a child. */
type TailWork =
	| { readonly kind: "row"; readonly row: EventRow }
	| { readonly kind: "catch-up"; readonly runId: string };

/** The child run ids of a plan run, in child order. */
async function childRunIds(input: TailPlanRunEventsInput): Promise<string[]> {
	const children = await input.repos.planRuns.listChildren(input.planRunId);
	return children.map((c) => c.runId).filter((v): v is string => v !== null);
}

export async function* tailPlanRunEvents(
	input: TailPlanRunEventsInput,
): AsyncGenerator<PlanRunEventRow, void, void> {
	const last = new Map<string, number>();
	const reader = (runId: string): RunReader => ({
		runId,
		events: input.repos.events,
		pageLimit: DEFAULT_SNAPSHOT_PAGE_LIMIT,
	});
	const work: TailWork[] = [];
	let waiter: (() => void) | null = null;
	const wake = (): void => {
		const fn = waiter;
		if (fn !== null) {
			waiter = null;
			fn();
		}
	};

	const subscribe = (runId: string): void => {
		if (last.has(runId)) return;
		last.set(runId, 0);
		if (!input.follow) return;
		const sub = input.broker.subscribe(runId, { signal: input.signal });
		void (async () => {
			try {
				for await (const row of sub) {
					work.push({ kind: "row", row });
					wake();
				}
			} catch {
				// Subscription errors end only that child's live feed; the
				// watcher's table reads keep its events flowing.
			}
		})();
	};

	const initial = await childRunIds(input);
	for (const runId of initial) subscribe(runId);
	for (const runId of initial) {
		last.set(runId, yield* catchUpRun(reader(runId), last.get(runId) ?? 0));
	}
	if (!input.follow) return;

	input.signal.addEventListener("abort", wake, { once: true });
	const watcher = setInterval(() => {
		void (async () => {
			try {
				for (const runId of await childRunIds(input)) subscribe(runId);
			} catch {
				// A transient read failure; the next tick retries discovery.
			}
			for (const runId of last.keys()) work.push({ kind: "catch-up", runId });
			wake();
		})();
	}, input.watchIntervalMs ?? WATCHER_INTERVAL_MS);

	try {
		while (!input.signal.aborted) {
			const item = work.shift();
			if (item === undefined) {
				await new Promise<void>((resolve) => {
					waiter = resolve;
				});
				continue;
			}
			const runId = item.kind === "row" ? item.row.runId : item.runId;
			const from = last.get(runId) ?? 0;
			const to =
				item.kind === "row"
					? yield* placeLiveRow(reader(runId), item.row, from)
					: yield* catchUpRun(reader(runId), from);
			last.set(runId, to);
		}
	} finally {
		clearInterval(watcher);
	}
}
