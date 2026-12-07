/**
 * `warren tail <run-id> [--no-follow] [--after <cursor> | --from-seq <n>]` —
 * stream a run's event log (warren-b048, pl-882c step 11; cursor warren#22).
 *
 * The reader polls `GET /runs/:id/events?since=&limit=` through the SDK's
 * `streamRunEvents` (the bounded read, warren-17c1) rather than holding the
 * server's follow stream open. The follow stream dedupes by `seq` alone and
 * so drops one of two events that share a `seq`, which a steer stamp
 * (`max(seq)+1`) and the agent's next event routinely do; a bounded read
 * returns every stored row. Each pass drains pages until a short page, then
 * checks the run state and waits {@link DEFAULT_POLL_INTERVAL_MS}. The pass
 * after the wait that followed the first terminal observation is the last,
 * so a writer's in-flight insert has one interval to commit. `--no-follow`
 * does one drain.
 *
 * Positions use the cursor in `../tail-cursor.ts`, so ties and late rows
 * inside its window are emitted exactly once and a reader can resume with
 * `--after <cursor>`.
 *
 * Output: ndjson (default) writes the raw RunEvent per line, pretty the
 * shared `renderEventLine`, json (`--json`) one `event` record per event
 * then a `result` record carrying the cursor reached (an `error` record on
 * a read failure, also carrying it). SIGINT detaches the LOCAL tail only
 * (exit 130) via the shared tailWithDetach wiring.
 */

import type { RunEvent, WarrenClient } from "../../client/index.ts";
import { isTerminalRunState } from "../../core/wire.ts";
import type { CliContext } from "../output.ts";
import {
	commandFailure,
	EXIT_RUN_FAILED,
	EXIT_SUCCESS,
	emitEvent,
	isJsonMode,
	outputMode,
	usageFailure,
	writeJsonLine,
	writeResult,
} from "../output.ts";
import { renderEventLine } from "../plan-run-renderer.ts";
import {
	advanceCursor,
	bareCursor,
	formatCursor,
	isCovered,
	parseCursor,
	sinceForCursor,
	type TailCursor,
} from "../tail-cursor.ts";
import { guardRemoteRun } from "./probe.ts";
import { type RemoteTailDeps, SIGINT_EXIT_CODE, tailWithDetach } from "./remote-tail.ts";

/** Wait between polls of a live run. */
export const DEFAULT_POLL_INTERVAL_MS = 1_000;

/** Events requested per bounded read. */
export const DEFAULT_PAGE_SIZE = 200;

export interface TailArgs {
	readonly runId: string;
	/** Keep polling until the run is terminal (default true). */
	readonly follow?: boolean;
	/** Replay only events with `seq > fromSeq`. */
	readonly fromSeq?: number;
	/** Resume after a cursor a previous `--json` record reported (or a bare seq). */
	readonly after?: string;
}

export interface TailDeps extends RemoteTailDeps {
	/** Override the poll interval (tests). */
	readonly pollIntervalMs?: number;
	/** Override the page size (tests). */
	readonly pageSize?: number;
	/** Abortable sleep (tests). */
	readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

export interface TailResult {
	readonly exitCode: number;
	readonly runId?: string;
	/** The cursor reached: the last emitted, else the start cursor, else null. */
	readonly cursor?: string | null;
}

/** One emitted event and the cursor that resumes after it. */
interface Positioned {
	readonly event: RunEvent;
	readonly cursor: TailCursor;
}

/** A full page that held no new event: the window holds more rows than a page. */
export class TailPageStallError extends Error {
	readonly code = "tail_page_stall";
}

export async function runTail(
	context: CliContext,
	deps: TailDeps,
	args: TailArgs,
): Promise<TailResult> {
	const start = resolveStart(context, args);
	if (typeof start === "number") return { exitCode: start, runId: args.runId };

	const guard = await guardRemoteRun(context, deps.client, args.runId, deps.probeTimeoutMs);
	if (guard !== null) return guard;

	const follow = args.follow ?? true;
	let cursor = start;
	let emitted = 0;
	const outcome = await tailWithDetach<Positioned>({
		context,
		detachHint:
			`warren: detaching from run ${args.runId} (the remote run keeps going; ` +
			`cancel it with warren cancel ${args.runId}). Ctrl-C again to exit.\n`,
		stream: (signal) => pollRunEvents(deps, { runId: args.runId, follow, start, signal }),
		onEvent: ({ event, cursor: next }) => {
			cursor = next;
			emitted += 1;
			writeEvent(context, args.runId, event, next);
		},
		...(deps.onSigint !== undefined ? { onSigint: deps.onSigint } : {}),
		...(deps.exit !== undefined ? { exit: deps.exit } : {}),
	});

	const reached = cursor === null ? null : formatCursor(cursor);
	if (outcome.kind === "error") {
		const failed = commandFailure(context, outcome.err, {
			exitCode: EXIT_RUN_FAILED,
			cursor: reached,
		});
		return { exitCode: failed.exitCode, runId: args.runId, cursor: reached };
	}
	const detached = outcome.kind === "detached";
	if (isJsonMode(context)) {
		writeResult(context, { runId: args.runId, cursor: reached, events: emitted, follow, detached });
	}
	return {
		exitCode: detached ? SIGINT_EXIT_CODE : EXIT_SUCCESS,
		runId: args.runId,
		cursor: reached,
	};
}

/**
 * The start position from `--after` / `--from-seq`, or the usage-error exit
 * code when the flags are invalid.
 */
function resolveStart(context: CliContext, args: TailArgs): TailCursor | null | number {
	if (args.after !== undefined && args.fromSeq !== undefined) {
		return usageFailure(context, "--after and --from-seq are mutually exclusive");
	}
	if (args.fromSeq !== undefined) {
		if (!(Number.isSafeInteger(args.fromSeq) && args.fromSeq >= 0)) {
			return usageFailure(context, "--from-seq must be a non-negative integer");
		}
		return bareCursor(args.fromSeq);
	}
	if (args.after === undefined) return null;
	try {
		return parseCursor(args.after);
	} catch (err) {
		return commandFailure(context, err).exitCode;
	}
}

function writeEvent(context: CliContext, runId: string, event: RunEvent, cursor: TailCursor): void {
	const mode = outputMode(context);
	if (mode === "json") {
		emitEvent(context, runId, formatCursor(cursor), event);
	} else if (mode === "pretty") {
		context.stdio.stdout.write(`${renderEventLine(event)}\n`);
	} else {
		writeJsonLine(context.stdio.stdout, event);
	}
}

interface PollInput {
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
	deps: TailDeps,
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
	deps: TailDeps,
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
