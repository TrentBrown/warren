/**
 * Shared fixtures for the `warren run` tests (run.test.ts, run.json.test.ts):
 * a capture context, a mocked WarrenClient and row/event builders. Split out
 * so both suites stay under the file-size budget (warren#22).
 */

import {
	type CreateRunInput,
	type RunEvent,
	type RunRow,
	type SpawnRunResponse,
	type WaitForRunOptions,
	type WarrenClient,
	WarrenClientError,
} from "../../client/index.ts";
import type { CliContext } from "../output.ts";

export function captureContext(): { context: CliContext; out: string[]; err: string[] } {
	const out: string[] = [];
	const err: string[] = [];
	const context: CliContext = {
		env: {},
		stdio: {
			stdout: { write: (c) => out.push(c) },
			stderr: { write: (c) => err.push(c) },
		},
		spawn: async () => ({ stdout: "", stderr: "", exitCode: 0 }),
	};
	return { context, out, err };
}

export function parseLines(chunks: string[]): Array<Record<string, unknown>> {
	return chunks
		.join("")
		.trimEnd()
		.split("\n")
		.filter(Boolean)
		.map((l) => JSON.parse(l) as Record<string, unknown>);
}

export function runRow(over: Partial<RunRow> = {}): RunRow {
	return {
		id: "run-1",
		agentName: "claude-code",
		projectId: "prj_1",
		sandboxId: "bur-1",
		sandboxRunId: "brun-1",
		seedId: null,
		parentRunId: null,
		retryOf: null,
		cloneKind: null,
		mode: "batch",
		costBasis: "api",
		renderedAgentJson: {},
		state: "succeeded",
		failureReason: null,
		createdAt: null,
		commitsAhead: null,
		filesChanged: null,
		insertions: null,
		deletions: null,
		startedAt: "2026-08-04T00:00:00.000Z",
		workspaceReadyAt: null,
		agentReadyAt: null,
		agentEndedAt: null,
		reapedAt: null,
		endedAt: "2026-08-04T00:01:00.000Z",
		prompt: "do the thing",
		trigger: "cli",
		prUrl: "https://github.com/os-eco/warren/pull/42",
		prState: null,
		prMergedAt: null,
		targetBranch: null,
		branch: null,
		ref: null,
		baseCommit: null,
		baseSha: null,
		provider: null,
		model: null,
		salvageRef: null,
		salvagePath: null,
		costUsd: 0.01,
		tokensInput: 10,
		tokensOutput: 20,
		tokensCacheRead: 0,
		tokensCacheWrite: 0,
		previewState: null,
		previewPort: null,
		previewStartedAt: null,
		previewLastHitAt: null,
		previewFailureMessage: null,
		...over,
	};
}

export function runEvent(seq: number): RunEvent {
	return {
		id: seq,
		runId: "run-1",
		seq,
		ts: `2026-08-04T00:00:0${seq}.000Z`,
		kind: "stdout",
		stream: "stdout",
		payload: { text: `line ${seq}` },
	};
}

export interface MockClientInput {
	readonly probeError?: Error;
	readonly createError?: Error;
	readonly events?: readonly RunEvent[];
	readonly streamError?: Error;
	/** Final row returned by waitForRun / getRun once terminal (or the only snap). */
	readonly row?: RunRow;
	/**
	 * Sequence of getRun/waitForRun snapshots after the stream closes
	 * (warren-22cf). When set, waitForRun walks the list and only resolves
	 * once a terminal state appears (or throws wait_timeout if none does).
	 */
	readonly waitRows?: readonly RunRow[];
	readonly waitError?: Error;
	readonly createCalls?: CreateRunInput[];
	readonly waitCalls?: WaitForRunOptions[];
	readonly onStream?: (signal?: AbortSignal) => void;
}

export function isTerminal(state: string): boolean {
	return state === "succeeded" || state === "failed" || state === "cancelled";
}

export function waitTimeout(opts: WaitForRunOptions, lastState: string): WarrenClientError {
	return new WarrenClientError(
		408,
		"wait_timeout",
		`run run-1 did not reach a terminal state within ${opts.timeoutMs ?? 0}ms (last state: ${lastState})`,
	);
}

/** Resolve waitForRun against a row sequence or a single final row (warren-22cf). */
export function resolveWaitRow(input: MockClientInput, opts: WaitForRunOptions): RunRow {
	if (input.waitError !== undefined) throw input.waitError;
	const sequence = input.waitRows;
	if (sequence !== undefined) {
		const terminal = sequence.find((row) => isTerminal(row.state));
		if (terminal !== undefined) return terminal;
		const last = sequence[sequence.length - 1] ?? runRow({ state: "running" });
		throw waitTimeout(opts, last.state);
	}
	const row = input.row ?? runRow();
	if (!isTerminal(row.state)) throw waitTimeout(opts, row.state);
	return row;
}

/** Mocked WarrenClient (warren-97a2): the run command never touches a DB or a socket. */
export function mockClient(input: MockClientInput = {}): WarrenClient {
	const events = input.events ?? [];
	let snapIdx = 0;
	const nextSnap = (): RunRow => {
		const sequence = input.waitRows;
		if (sequence !== undefined && sequence.length > 0) {
			const row = sequence[Math.min(snapIdx, sequence.length - 1)] ?? runRow();
			snapIdx += 1;
			return row;
		}
		return input.row ?? runRow();
	};
	return {
		probe: async () => {
			if (input.probeError !== undefined) throw input.probeError;
		},
		createRun: async (body: CreateRunInput) => {
			input.createCalls?.push(body);
			if (input.createError !== undefined) throw input.createError;
			const spawned: SpawnRunResponse = {
				run: input.row ?? runRow({ state: "running", endedAt: null }),
				sandbox: { id: "bur-1", workspacePath: "/ws/run-1" },
			};
			return spawned;
		},
		streamRunEvents: (_runId: string, opts?: { signal?: AbortSignal }) =>
			(async function* (): AsyncGenerator<RunEvent, void, void> {
				input.onStream?.(opts?.signal);
				for (const event of events) {
					if (opts?.signal?.aborted === true) {
						throw new DOMException("The operation was aborted", "AbortError");
					}
					yield event;
				}
				if (input.streamError !== undefined) throw input.streamError;
				if (opts?.signal?.aborted === true) {
					throw new DOMException("The operation was aborted", "AbortError");
				}
			})(),
		getRun: async () => nextSnap(),
		waitForRun: async (_runId: string, opts: WaitForRunOptions = {}) => {
			input.waitCalls?.push(opts);
			return resolveWaitRow(input, opts);
		},
	} as unknown as WarrenClient;
}

export const ARGS = { agent: "claude-code", project: "prj_1", prompt: "do the thing" };
