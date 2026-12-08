/**
 * `warren wait --parent <coordinator-id> [--changed-since <cursor>]
 * [--timeout <duration>]` (warren#27, docs/design/coordinators.md,
 * "Attention and waiting"): block until any of the coordinator's workers
 * changes, or until the timeout, through the SDK's
 * `waitForCoordinatorChange`.
 *
 * Both outcomes are a `result` and exit 0: the worker-list body of the change
 * (`timedOut: false`), or `runs: []` with `timedOut: true` and the cursor to
 * resume from. A coordinator loops on it, so a timeout is the backstop
 * firing, not a failure. This module also owns the flag rules of both `wait`
 * forms and the `--timeout` grammar they share.
 */

import { waitForCoordinatorChange } from "../../client/index.ts";
import { parseDurationMs } from "../../preview/duration.ts";
import type { CliContext } from "../output.ts";
import { writeResult } from "../output.ts";
import { type RemoteDeps, runRemote } from "./remote-command.ts";
import { renderWorkers } from "./runs.ts";

/** `--parent` default budget: 30 minutes. */
const WAIT_PARENT_DEFAULT_TIMEOUT_MS = 30 * 60_000;
/** `--parent` ceiling: 24 hours. */
const WAIT_PARENT_MAX_TIMEOUT_MS = 24 * 60 * 60_000;

/**
 * Parse `--timeout`: a duration (`90s`, `10m`, `1h30m`) or, as before this
 * flag took durations, any positive finite number of seconds (`30`, `1.5`,
 * `1e3`). `null` when it is neither.
 */
function parseTimeoutMs(raw: string): number | null {
	const trimmed = raw.trim();
	if (/^(\d+(ms|s|m|h|d))+$/.test(trimmed)) {
		const ms = parseDurationMs(trimmed);
		return ms > 0 ? ms : null;
	}
	const seconds = trimmed === "" ? Number.NaN : Number(trimmed);
	return Number.isFinite(seconds) && seconds > 0 ? seconds * 1_000 : null;
}

export interface WaitFlags {
	readonly parent?: string;
	readonly changedSince?: string;
	readonly timeout?: string;
	readonly summary?: boolean;
}

export type WaitRequest =
	| { readonly kind: "run"; readonly runId: string; readonly timeoutMs?: number }
	| {
			readonly kind: "parent";
			readonly parent: string;
			readonly changedSince?: string;
			readonly timeoutMs: number;
	  };

function parentRequest(parent: string, flags: WaitFlags, timeoutMs: number | undefined) {
	if (parent === "") return "--parent needs a coordinator id";
	if (flags.summary === true) return "--summary does not combine with --parent";
	if (timeoutMs !== undefined && timeoutMs > WAIT_PARENT_MAX_TIMEOUT_MS) {
		return "--timeout with --parent must be at most 24h";
	}
	return {
		kind: "parent" as const,
		parent,
		...(flags.changedSince !== undefined ? { changedSince: flags.changedSince } : {}),
		timeoutMs: timeoutMs ?? WAIT_PARENT_DEFAULT_TIMEOUT_MS,
	};
}

/** Resolve `wait`'s argument and flags into one request, or the usage error. */
export function resolveWaitRequest(
	runId: string | undefined,
	flags: WaitFlags,
): WaitRequest | string {
	const timeoutMs = flags.timeout === undefined ? undefined : parseTimeoutMs(flags.timeout);
	if (timeoutMs === null) {
		return "--timeout must be a positive number of seconds or a duration (90s, 10m, 1h30m)";
	}
	if (runId !== undefined && flags.parent !== undefined) {
		return "give a <run-id> or --parent, not both";
	}
	if (flags.parent !== undefined) return parentRequest(flags.parent, flags, timeoutMs);
	if (flags.changedSince !== undefined) return "--changed-since requires --parent";
	if (runId === undefined) return "give a <run-id>, or --parent <coordinator-id>";
	return { kind: "run", runId, ...(timeoutMs !== undefined ? { timeoutMs } : {}) };
}

function formatBudget(ms: number): string {
	return ms % 60_000 === 0 ? `${ms / 60_000}m` : `${ms / 1_000}s`;
}

export async function runWaitParent(
	context: CliContext,
	deps: RemoteDeps,
	request: Extract<WaitRequest, { kind: "parent" }>,
): Promise<{ readonly exitCode: number }> {
	return runRemote(context, deps, async () => {
		const result = await waitForCoordinatorChange(deps.client, request.parent, {
			timeoutMs: request.timeoutMs,
			...(request.changedSince !== undefined ? { changedSince: request.changedSince } : {}),
		});
		const empty = `no change within ${formatBudget(request.timeoutMs)}`;
		writeResult(context, result, renderWorkers(result, empty));
	});
}
