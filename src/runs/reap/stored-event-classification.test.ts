import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { AppendEventInput } from "../../db/repos/events.ts";
import { detectRuntimeTerminal } from "../stream/terminal-detect.ts";
import { classifyTerminalProviderError, detectTerminalProviderError } from "./provider-error.ts";
import { detectSpawnExecFailure, inferFailureReason } from "./state.ts";
import { type Ctx, setup } from "./test-helpers.ts";

/**
 * warren#8 moved credential redaction into `EventsRepo.append`, so every
 * classifier that reads stored rows now reads scrubbed payloads. These tests
 * store events that carry credentials, then run the stored-row classifiers
 * and compare them with the same classifier over the raw, unscrubbed events.
 */

// Fabricated values. None is a real credential.
const SHAPED_TOKEN = `ghs_${"A".repeat(36)}`;
const UNKNOWN_SHAPE = "s3cretNoKnownShape42";

type Event = Omit<AppendEventInput, "runId" | "sandboxEventSeq" | "ts">;

describe("stored-event classification after persistence scrubbing (warren#8)", () => {
	let ctx: Ctx;

	beforeEach(async () => {
		ctx = await setup();
	});

	afterEach(async () => {
		await ctx.db.close();
	});

	async function store(events: readonly Event[]): Promise<void> {
		let seq = 0;
		for (const event of events) {
			seq += 1;
			await ctx.repos.events.append({
				...event,
				runId: ctx.runId,
				sandboxEventSeq: seq,
				ts: new Date(2026, 11, 5, 12, 0, seq).toISOString(),
			});
		}
	}

	async function storedText(): Promise<string> {
		return JSON.stringify(await ctx.repos.events.listByRun(ctx.runId));
	}

	test("the provider-error classifier gives the same signal on stored and raw events", async () => {
		const body = `{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key ${SHAPED_TOKEN}"}}`;
		const raw: Event[] = [
			{
				kind: "state_change",
				stream: "system",
				payload: {
					type: "turn_end",
					message: {
						provider: "anthropic",
						model: "claude-opus-5-5",
						stopReason: "error",
						errorMessage: `401 ${body} via https://user:${UNKNOWN_SHAPE}@proxy.example`,
					},
				},
			},
		];
		await store(raw);

		const fromStored = await detectTerminalProviderError(ctx.repos, ctx.runId, {
			envPattern: null,
		});
		const fromRaw = classifyTerminalProviderError(
			raw.map((e) => ({ kind: e.kind, stream: e.stream ?? null, payload: e.payload })),
			{ envPattern: null },
		);

		expect(fromStored).not.toBeNull();
		expect(fromStored).toEqual(fromRaw);
		expect(fromStored?.httpStatus).toBe(401);
		expect(fromStored?.provider).toBe("anthropic");
		expect(fromStored?.model).toBe("claude-opus-5-5");
		expect(fromStored?.message).toContain("authentication_error");
		const stored = await storedText();
		expect(stored).not.toContain(SHAPED_TOKEN);
		expect(stored).not.toContain(UNKNOWN_SHAPE);
	});

	test("failure-reason inference still finds a sandbox error line that carried a credential", async () => {
		await store([
			{
				kind: "text",
				stream: "stderr",
				payload: { text: `bwrap: cannot mount https://x:${UNKNOWN_SHAPE}@host: denied` },
			},
		]);
		expect(await inferFailureReason(ctx.repos, ctx.runId, "running")).toBe("sandbox_failed");
		expect(await storedText()).not.toContain(UNKNOWN_SHAPE);
	});

	test("spawn-exec failure detection still matches a stored system error with a credential", async () => {
		await store([
			{
				kind: "error",
				stream: "system",
				payload: { message: `Executable not found in $PATH: "docker" (token ${SHAPED_TOKEN})` },
			},
		]);
		expect(await detectSpawnExecFailure(ctx.repos, ctx.runId)).toBe(true);
		expect(await inferFailureReason(ctx.repos, ctx.runId, "running")).toBe("spawn_failed");
		expect(await storedText()).not.toContain(SHAPED_TOKEN);
	});

	test("the runtime terminal detector reads the same outcome from stored rows", async () => {
		const raw: Event[] = [
			{
				kind: "state_change",
				stream: "system",
				payload: {
					type: "result",
					subtype: "error_during_execution",
					is_error: true,
					result: `push rejected for https://x-access-token:${UNKNOWN_SHAPE}@github.com/o/r`,
				},
			},
			{
				kind: "state_change",
				stream: "system",
				payload: { type: "agent_end", stopReason: "stop", apiKey: UNKNOWN_SHAPE },
			},
		];
		await store(raw);
		const outcomes = (views: { kind: string; stream: string | null; payload: unknown }[]) =>
			views.map((v, i) => detectRuntimeTerminal({ seq: i + 1, ts: "", ...v }));
		const rows = await ctx.repos.events.listByRun(ctx.runId);
		expect(
			outcomes(rows.map((r) => ({ kind: r.kind, stream: r.stream, payload: r.payloadJson }))),
		).toEqual(["failed", "succeeded"]);

		expect(
			outcomes(rows.map((r) => ({ kind: r.kind, stream: r.stream, payload: r.payloadJson }))),
		).toEqual(
			outcomes(raw.map((e) => ({ kind: e.kind, stream: e.stream ?? null, payload: e.payload }))),
		);
		expect(await storedText()).not.toContain(UNKNOWN_SHAPE);
	});
});
