import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { SqliteDrizzleDb } from "../../db/client.ts";
import { DrizzleAdapter } from "../../db/repos/drizzle-adapter.ts";
import type { AppendEventInput } from "../../db/repos/events.ts";
import {
	buildEnvSecretPattern,
	buildPersistedEnvSecretPattern,
	scrubPersistedPayload,
} from "../../observability/event-scrub.ts";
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

	/**
	 * Insert `events` unscrubbed into a fresh run of the same project,
	 * bypassing `append`, as rows were stored before warren#8. Returns the
	 * run id, so a repos-reading classifier can run over the raw events.
	 */
	async function storeRaw(events: readonly Event[]): Promise<string> {
		const base = await ctx.repos.runs.require(ctx.runId);
		if (base.projectId === null) throw new Error("fixture run has no project");
		const run = await ctx.repos.runs.create({
			agentName: base.agentName,
			projectId: base.projectId,
			prompt: "p",
			renderedAgentJson: {},
			trigger: "manual",
		});
		const adapter = DrizzleAdapter.for(ctx.db);
		let seq = 0;
		for (const event of events) {
			seq += 1;
			await (adapter.drizzle as SqliteDrizzleDb).insert(adapter.schema.events).values({
				runId: run.id,
				sandboxEventSeq: seq,
				ts: new Date(2026, 11, 5, 12, 0, seq).toISOString(),
				kind: event.kind,
				stream: event.stream ?? null,
				payloadJson: event.payload,
			});
		}
		return run.id;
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

	test("an upstream JSON body is extracted from stored events as it is from raw ones", async () => {
		// The body carries a credential shape and a `host:port` URL followed by
		// an `@` later in the JSON; neither may break the stored JSON text.
		const body = JSON.stringify({
			type: "error",
			error: {
				type: "invalid_request_error",
				message: `key ${SHAPED_TOKEN} rejected`,
				endpoint: "http://gateway.internal:8080",
				contact: "ops@example.invalid",
			},
		});
		const raw: Event[] = [
			{
				kind: "state_change",
				stream: "system",
				payload: {
					type: "turn_end",
					message: { stopReason: "error", errorMessage: `429 ${body}` },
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
		expect(fromStored).toEqual(fromRaw);
		expect(fromStored?.httpStatus).toBe(429);
		expect(fromStored?.upstreamBody).not.toBeNull();
		expect(fromStored?.upstreamBody).toContain("http://gateway.internal:8080");
		expect(fromStored?.message).toContain("rejected");
		expect(await storedText()).not.toContain(SHAPED_TOKEN);
	});

	test("a redacted endpoint URL's port is never read as the HTTP status", () => {
		// The env holds a non-bare endpoint URL (so storage redacts it) whose
		// port is a 4xx number that precedes the real status in the text.
		const env = { ANTHROPIC_BASE_URL: "https://gw.example.invalid:443/v1" };
		const raw = [
			{
				kind: "state_change",
				stream: "system",
				payload: {
					type: "turn_end",
					message: {
						stopReason: "error",
						errorMessage: `POST ${env.ANTHROPIC_BASE_URL}/messages failed: 529 overloaded`,
					},
				},
			},
		];
		const stored = raw.map((e) => ({
			...e,
			payload: scrubPersistedPayload(e.payload, buildPersistedEnvSecretPattern(env)),
		}));
		const options = { envPattern: buildEnvSecretPattern(env) };
		const fromRaw = classifyTerminalProviderError(raw, options);
		expect(fromRaw?.httpStatus).toBe(529);
		expect(classifyTerminalProviderError(stored, options)).toEqual(fromRaw);
	});

	test("failure-reason inference still finds a sandbox error line that carried a credential", async () => {
		const raw: Event[] = [
			{
				kind: "text",
				stream: "stderr",
				payload: { text: `bwrap: cannot mount https://x:${UNKNOWN_SHAPE}@host: denied` },
			},
		];
		await store(raw);
		const rawRunId = await storeRaw(raw);
		expect(await inferFailureReason(ctx.repos, ctx.runId, "running")).toBe("sandbox_failed");
		expect(await inferFailureReason(ctx.repos, rawRunId, "running")).toBe("sandbox_failed");
		expect(await storedText()).not.toContain(UNKNOWN_SHAPE);
	});

	test("spawn-exec failure detection still matches a stored system error with a credential", async () => {
		const raw: Event[] = [
			{
				kind: "error",
				stream: "system",
				payload: { message: `Executable not found in $PATH: "docker" (token ${SHAPED_TOKEN})` },
			},
		];
		await store(raw);
		const rawRunId = await storeRaw(raw);
		expect(await detectSpawnExecFailure(ctx.repos, ctx.runId)).toBe(true);
		expect(await detectSpawnExecFailure(ctx.repos, rawRunId)).toBe(true);
		expect(await inferFailureReason(ctx.repos, ctx.runId, "running")).toBe("spawn_failed");
		expect(await inferFailureReason(ctx.repos, rawRunId, "running")).toBe("spawn_failed");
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
