/**
 * `warren tail <run-id> [--no-follow] [--after <cursor> | --from-seq <n>]` —
 * stream a run's event log (warren-b048, pl-882c step 11; cursor warren#22).
 *
 * Events come from the bounded-page reader in `../tail-reader.ts`, in every
 * output mode; positions use the cursor in `../tail-cursor.ts`, so a reader
 * can resume with `--after <cursor>`.
 *
 * Output: ndjson (default) writes the raw RunEvent per line, pretty the
 * shared `renderEventLine`, json (`--json`) one `event` record per event
 * then a `result` record carrying the cursor reached. Every json `error`
 * record carries `cursor` too: the cursor reached, else the `--after` value,
 * else null. A read failure exits 1, or 4 when the server rejected the
 * token. SIGINT detaches the LOCAL tail only (exit 130) via the shared
 * tailWithDetach wiring.
 */

import type { RunEvent } from "../../client/index.ts";
import type { CliContext } from "../output.ts";
import {
	commandFailure,
	EXIT_AUTH_REJECTED,
	EXIT_RUN_FAILED,
	EXIT_SUCCESS,
	emitEvent,
	exitCodeForError,
	isJsonMode,
	outputMode,
	usageFailure,
	writeJsonLine,
	writeResult,
} from "../output.ts";
import { renderEventLine } from "../plan-run-renderer.ts";
import { bareCursor, formatCursor, parseCursor, type TailCursor } from "../tail-cursor.ts";
import { type Positioned, pollRunEvents, type TailReaderDeps } from "../tail-reader.ts";
import { guardRemoteRun } from "./probe.ts";
import { type RemoteTailDeps, SIGINT_EXIT_CODE, tailWithDetach } from "./remote-tail.ts";

export interface TailArgs {
	readonly runId: string;
	/** Keep polling until the run is terminal (default true). */
	readonly follow?: boolean;
	/** Replay only events with `seq > fromSeq`. */
	readonly fromSeq?: number;
	/** Resume after a cursor a previous `--json` record reported (or a bare seq). */
	readonly after?: string;
}

export interface TailDeps extends RemoteTailDeps, Omit<TailReaderDeps, "client"> {}

export interface TailResult {
	readonly exitCode: number;
	readonly runId?: string;
	/** The cursor reached: the last emitted, else the start cursor, else null. */
	readonly cursor?: string | null;
}

export async function runTail(
	context: CliContext,
	deps: TailDeps,
	args: TailArgs,
): Promise<TailResult> {
	const start = resolveStart(context, args);
	if (typeof start === "number") return { exitCode: start, runId: args.runId };

	// Every terminal record carries the resume position, preflight failures
	// included. A valid `--after` value is echoed as given.
	const startText = start === null ? null : (args.after ?? formatCursor(start));
	const guard = await guardRemoteRun(context, deps.client, args.runId, deps.probeTimeoutMs, {
		cursor: startText,
	});
	if (guard !== null) return { ...guard, runId: args.runId, cursor: startText };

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

	const reached = cursor === null ? null : cursor === start ? startText : formatCursor(cursor);
	if (outcome.kind === "error") {
		// A rejected token keeps its exit code 4; any other read failure is 1.
		const auth = exitCodeForError(outcome.err) === EXIT_AUTH_REJECTED;
		const failed = commandFailure(context, outcome.err, {
			exitCode: auth ? EXIT_AUTH_REJECTED : EXIT_RUN_FAILED,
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

/** Flag errors leave no valid position to resume from. */
const NO_CURSOR = { cursor: null } as const;

/**
 * The start position from `--after` / `--from-seq`, or the usage-error exit
 * code when the flags are invalid.
 */
function resolveStart(context: CliContext, args: TailArgs): TailCursor | null | number {
	if (args.after !== undefined && args.fromSeq !== undefined) {
		return usageFailure(context, "--after and --from-seq are mutually exclusive", NO_CURSOR);
	}
	if (args.fromSeq !== undefined) {
		if (!(Number.isSafeInteger(args.fromSeq) && args.fromSeq >= 0)) {
			return usageFailure(context, "--from-seq must be a non-negative integer", NO_CURSOR);
		}
		return bareCursor(args.fromSeq);
	}
	if (args.after === undefined) return null;
	try {
		return parseCursor(args.after);
	} catch (err) {
		return commandFailure(context, err, NO_CURSOR).exitCode;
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
