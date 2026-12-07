import { describe, expect, test } from "bun:test";
import {
	type CreateRunInput,
	type WaitForRunOptions,
	WarrenClientError,
	WarrenUnreachableError,
} from "../../client/index.ts";
import type { CliContext } from "../output.ts";
import {
	ARGS,
	captureContext,
	mockClient,
	parseLines,
	runEvent,
	runRow,
} from "./fixtures/run-command.test-helpers.ts";
import { runRun } from "./run.ts";

describe("runRun", () => {
	test("rejects empty agent/project/prompt with exit 2", async () => {
		const { context, err } = captureContext();
		const result = await runRun(context, { client: mockClient() }, { ...ARGS, prompt: "" });
		expect(result.exitCode).toBe(2);
		expect(err.join("")).toContain("--prompt are all required");
	});

	test("forwards --rescue-from as rescueFromRunId on POST /runs (#1241)", async () => {
		const { context } = captureContext();
		const createCalls: CreateRunInput[] = [];
		const result = await runRun(
			context,
			{ client: mockClient({ createCalls }) },
			{ ...ARGS, rescueFrom: "run_salvaged1234" },
		);
		expect(result.exitCode).toBe(0);
		expect(createCalls[0]?.rescueFromRunId).toBe("run_salvaged1234");
		// Explicit fields still ride along as overrides of the inherited config.
		expect(createCalls[0]?.agent).toBe("claude-code");
		expect(createCalls[0]?.prompt).toBe("do the thing");
	});

	test("one-click rescue dispatches with only rescueFromRunId (#1241)", async () => {
		const { context } = captureContext();
		const createCalls: CreateRunInput[] = [];
		const result = await runRun(
			context,
			{ client: mockClient({ createCalls }) },
			{ agent: "", project: "", prompt: "", rescueFrom: "run_salvaged1234" },
		);
		expect(result.exitCode).toBe(0);
		// Absent fields are omitted, never sent as empty strings that would
		// override the config inherited from the salvaged source run.
		expect(createCalls).toEqual([{ rescueFromRunId: "run_salvaged1234", trigger: "cli" }]);
	});
	test("rejects empty agent/project/prompt with exit 2", async () => {
		const { context, err } = captureContext();
		const result = await runRun(context, { client: mockClient() }, { ...ARGS, prompt: "" });
		expect(result.exitCode).toBe(2);
		expect(err.join("")).toContain("--prompt are all required");
	});

	test("an unreachable server exits 3 before dispatching", async () => {
		const { context, err } = captureContext();
		const createCalls: CreateRunInput[] = [];
		const client = mockClient({
			probeError: new WarrenUnreachableError("connection refused"),
			createCalls,
		});
		const result = await runRun(context, { client }, ARGS);
		expect(result.exitCode).toBe(3);
		expect(err.join("")).toContain("connection refused");
		expect(createCalls).toEqual([]);
	});

	test("dispatches via POST /runs with the trigger + overrides forwarded", async () => {
		const { context } = captureContext();
		const createCalls: CreateRunInput[] = [];
		const result = await runRun(
			context,
			{ client: mockClient({ createCalls }) },
			{ ...ARGS, trigger: "manual", providerOverride: "anthropic", modelOverride: "opus" },
		);
		expect(result.exitCode).toBe(0);
		expect(createCalls).toEqual([
			{
				agent: "claude-code",
				project: "prj_1",
				prompt: "do the thing",
				trigger: "manual",
				providerOverride: "anthropic",
				modelOverride: "opus",
			},
		]);
	});

	test("forwards --max-cost-usd as the per-run spend cap (warren-a63d)", async () => {
		const { context } = captureContext();
		const createCalls: CreateRunInput[] = [];
		await runRun(context, { client: mockClient({ createCalls }) }, { ...ARGS, maxCostUsd: 3.5 });
		expect(createCalls[0]?.maxCostUsd).toBe(3.5);
	});

	test("forwards --seed as seedId on POST /runs (warren-ca2f)", async () => {
		const { context } = captureContext();
		const createCalls: CreateRunInput[] = [];
		await runRun(
			context,
			{ client: mockClient({ createCalls }) },
			{ ...ARGS, seedId: "warren-ca2f" },
		);
		expect(createCalls[0]?.seedId).toBe("warren-ca2f");
	});

	test("omits seedId when --seed is not given", async () => {
		const { context } = captureContext();
		const createCalls: CreateRunInput[] = [];
		await runRun(context, { client: mockClient({ createCalls }) }, ARGS);
		expect(createCalls[0]?.seedId).toBeUndefined();
	});

	test("defaults the trigger label to cli", async () => {
		const { context } = captureContext();
		const createCalls: CreateRunInput[] = [];
		await runRun(context, { client: mockClient({ createCalls }) }, ARGS);
		expect(createCalls[0]?.trigger).toBe("cli");
	});

	test("streams events as NDJSON and exits 0 on succeeded", async () => {
		const { context, out } = captureContext();
		const result = await runRun(
			context,
			{ client: mockClient({ events: [runEvent(1), runEvent(2)] }) },
			ARGS,
		);
		expect(result.exitCode).toBe(0);
		expect(result.runId).toBe("run-1");
		expect(result.state).toBe("succeeded");
		const lines = parseLines(out);
		expect(lines[0]?.event).toBe("run.spawned");
		expect(lines[1]?.event).toBe("run.event");
		expect(lines[1]?.seq).toBe(1);
		expect(lines[2]?.event).toBe("run.event");
		expect(lines[3]?.event).toBe("run.terminal");
		expect(lines[3]?.state).toBe("succeeded");
		expect(lines[3]?.prUrl).toBe("https://github.com/os-eco/warren/pull/42");
	});

	test("a failed terminal state exits 1", async () => {
		const { context } = captureContext();
		const result = await runRun(
			context,
			{ client: mockClient({ row: runRow({ state: "failed", failureReason: "oom_killed" }) }) },
			ARGS,
		);
		expect(result.exitCode).toBe(1);
		expect(result.state).toBe("failed");
	});

	test("a dispatch failure exits 1 with the server error on stderr", async () => {
		const { context, err } = captureContext();
		const client = mockClient({ createError: new Error("unknown agent: nope") });
		const result = await runRun(context, { client }, ARGS);
		expect(result.exitCode).toBe(1);
		expect(err.join("")).toContain("unknown agent");
	});

	test("SIGINT detaches the tail without cancelling the remote run (exit 130)", async () => {
		const { context, err } = captureContext();
		let sigintHandler: (() => void) | undefined;
		const client = mockClient({
			events: [runEvent(1)],
			onStream: () => sigintHandler?.(),
		});
		const result = await runRun(
			context,
			{
				client,
				onSigint: (handler) => {
					sigintHandler = handler;
					return () => undefined;
				},
			},
			ARGS,
		);
		expect(result.exitCode).toBe(130);
		expect(err.join("")).toContain("detaching from run run-1");
	});

	test("polls past a non-terminal stream close until the true terminal state (warren-22cf)", async () => {
		const { context, out } = captureContext();
		const waitCalls: WaitForRunOptions[] = [];
		const result = await runRun(
			context,
			{
				client: mockClient({
					events: [runEvent(1)],
					waitCalls,
					waitRows: [
						runRow({ state: "running", endedAt: null, prUrl: null }),
						runRow({ state: "succeeded" }),
					],
				}),
				waitForRunOptions: { intervalMs: 1, timeoutMs: 5_000 },
			},
			ARGS,
		);
		expect(result.exitCode).toBe(0);
		expect(result.state).toBe("succeeded");
		expect(waitCalls).toHaveLength(1);
		expect(waitCalls[0]?.timeoutMs).toBe(5_000);
		const lines = parseLines(out);
		const terminal = lines.find((l) => l.event === "run.terminal");
		expect(terminal?.state).toBe("succeeded");
		expect(lines.some((l) => l.event === "run.stream_ended")).toBe(false);
	});

	test("a post-stream wait timeout emits run.stream_ended, not a bogus terminal (warren-22cf)", async () => {
		const { context, out, err } = captureContext();
		const result = await runRun(
			context,
			{
				client: mockClient({
					events: [runEvent(1)],
					waitRows: [runRow({ state: "running", endedAt: null, prUrl: null })],
				}),
				waitForRunOptions: { intervalMs: 1, timeoutMs: 10 },
			},
			ARGS,
		);
		expect(result.exitCode).toBe(1);
		expect(result.state).toBeUndefined();
		const lines = parseLines(out);
		const ended = lines.find((l) => l.event === "run.stream_ended");
		expect(ended).toBeDefined();
		expect(ended?.state).toBe("running");
		expect(ended?.reason).toBe("await_terminal_timeout");
		expect(lines.some((l) => l.event === "run.terminal")).toBe(false);
		expect(err.join("")).toContain("did not reach a terminal state");
	});

	test("pretty mode names the stream-ended-but-not-terminal case (warren-22cf)", async () => {
		const { context, out } = captureContext();
		const prettyContext: CliContext = { ...context, output: "pretty" };
		const result = await runRun(
			prettyContext,
			{
				client: mockClient({
					waitRows: [runRow({ state: "running", endedAt: null, prUrl: null })],
				}),
				waitForRunOptions: { intervalMs: 1, timeoutMs: 10 },
			},
			ARGS,
		);
		expect(result.exitCode).toBe(1);
		const text = out.join("");
		expect(text).toContain("stream ended but run is not terminal yet");
		expect(text).toContain("last state: running");
		expect(text).not.toContain("run.terminal");
		expect(text).not.toMatch(/✔ run run-1/);
	});
});

describe("runRun output contract (warren-b61e)", () => {
	test("pretty mode renders a dispatch line, pretty events, and a terminal glyph", async () => {
		const { context, out } = captureContext();
		const prettyContext: CliContext = { ...context, output: "pretty" };
		const result = await runRun(
			prettyContext,
			{ client: mockClient({ events: [runEvent(1)] }) },
			ARGS,
		);
		expect(result.exitCode).toBe(0);
		const text = out.join("");
		expect(text).toContain("▶ run run-1 dispatched");
		expect(text).toContain("[00:00:01]");
		expect(text).toContain("✔ run run-1 succeeded");
		expect(text).toContain("https://github.com/os-eco/warren/pull/42");
	});

	test("an auth rejection during dispatch exits 4", async () => {
		const { context, err } = captureContext();
		const client = mockClient({
			createError: new WarrenClientError(401, "unauthorized", "bad token"),
		});
		const result = await runRun(context, { client }, ARGS);
		expect(result.exitCode).toBe(4);
		expect(err.join("")).toContain("bad token");
	});
});
