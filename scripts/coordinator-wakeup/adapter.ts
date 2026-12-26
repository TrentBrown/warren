import type { WarrenClient } from "../../src/client/client.ts";
import { waitForCoordinatorChange } from "../../src/client/coordinator-wait.ts";
import { type CoordinatorRunsView, listCoordinatorRuns } from "../../src/client/coordinators.ts";

/** One private session on one Warren server. Only prompt crosses the notification boundary. */
interface Subscription<Statuses> {
	readonly enabled?: boolean;
	readonly client: WarrenClient;
	readonly coordinatorId: string;
	readonly signal: AbortSignal;
	readonly timeoutMs: number;
	/** The host keeps these checkpoints separate for each server. */
	readonly checkpoints: {
		get(id: string): string | undefined;
		set(id: string, cursor: string): void;
	};
	readonly prompt: () => Promise<void>;
	/** Read every tracked workflow, returning an empty collection for a plain session. */
	readonly readGovernedStatuses: () => Promise<Statuses>;
	readonly report: (workers: CoordinatorRunsView, statuses: Statuses) => Promise<void>;
}

function checkParent(view: CoordinatorRunsView, id: string): void {
	if (view.coordinatorId !== id) throw new Error("Unexpected coordinator in worker list");
}

async function poll<Statuses>(session: Subscription<Statuses>): Promise<void> {
	const { client, coordinatorId: id, checkpoints, signal, timeoutMs } = session;
	signal.throwIfAborted();
	const changedSince = checkpoints.get(id);
	// A wait without a cursor would silently baseline an already open question.
	const change =
		changedSince === undefined
			? await listCoordinatorRuns(client, id)
			: await waitForCoordinatorChange(client, id, { changedSince, timeoutMs, signal });
	signal.throwIfAborted();
	checkParent(change, id);
	if (("timedOut" in change && change.timedOut) || change.cursor === changedSince) return;

	if (!change.runs.some((worker) => worker.attention.length > 0)) {
		await checkpoints.set(id, change.cursor);
		return;
	}

	await session.prompt();
	signal.throwIfAborted();
	const workers = await listCoordinatorRuns(client, id);
	checkParent(workers, id);
	signal.throwIfAborted();
	const statuses = await session.readGovernedStatuses();
	signal.throwIfAborted();
	await session.report(workers, statuses);
	// A change that arrived during the prompt is already covered by this full report.
	await checkpoints.set(id, workers.cursor);
}

// One owner per canonical server URL and coordinator in this host process.
const owners = new Set<string>();

/** The host schedules the next poll after this one settles. Concurrent calls share one wait. */
export function subscribe<Statuses>(session: Subscription<Statuses>) {
	if (session.enabled !== true) return undefined;
	const { signal, coordinatorId, client } = session;
	signal.throwIfAborted();
	const server = new URL(client.config.baseUrl).href.replace(/\/$/, "");
	const key = JSON.stringify([server, coordinatorId]);
	if (owners.has(key)) throw new Error("Coordinator already subscribed");
	owners.add(key);

	let pending: Promise<void> | undefined;
	signal.addEventListener(
		"abort",
		() => {
			if (!pending) owners.delete(key);
		},
		{ once: true },
	);
	return () => {
		if (signal.aborted) return Promise.reject(signal.reason);
		// Reserve the wait before invoking host code, including checkpoint reads.
		pending ??= Promise.resolve()
			.then(() => poll(session))
			.finally(() => {
				pending = undefined;
				if (signal.aborted) owners.delete(key);
			});
		return pending;
	};
}
