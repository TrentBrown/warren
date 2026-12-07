import { describe, expect, test } from "bun:test";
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

describe("runRun --json (warren#22)", () => {
	test("json mode streams spawned progress, cursor event records, then one result (warren#22)", async () => {
		const { context, out } = captureContext();
		const jsonContext: CliContext = { ...context, output: "json", command: "run" };
		const result = await runRun(
			jsonContext,
			{ client: mockClient({ events: [runEvent(1), runEvent(2)] }) },
			ARGS,
		);
		expect(result.exitCode).toBe(0);
		const records = parseLines(out);
		for (const record of records) {
			expect(record.schema).toBe("warren.cli/v1");
			expect(record.command).toBe("run");
		}
		expect(records.map((r) => r.type)).toEqual(["progress", "event", "event", "result"]);
		expect(records[0]).toMatchObject({
			stage: "spawned",
			data: { runId: "run-1", sandboxId: "bur-1" },
		});
		expect(records[1]).toMatchObject({ runId: "run-1", cursor: "1:1", data: { seq: 1 } });
		expect(records[2]).toMatchObject({ cursor: "2:1-1.2", data: { seq: 2 } });
		expect(records[3]?.data).toEqual({
			runId: "run-1",
			state: "succeeded",
			failureReason: null,
			prUrl: "https://github.com/os-eco/warren/pull/42",
		});
	});

	test("json mode ends a not-terminal-in-time run with a wait_timeout error record", async () => {
		const { context, out } = captureContext();
		const result = await runRun(
			{ ...context, output: "json", command: "run" },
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
		const records = parseLines(out);
		const last = records[records.length - 1];
		expect(last).toMatchObject({ type: "error", exitCode: 1, error: { code: "wait_timeout" } });
		expect(records.filter((r) => r.type === "error" || r.type === "result")).toHaveLength(1);
	});

	test("json mode reports a usage error as an error record", async () => {
		const { context, out } = captureContext();
		const result = await runRun(
			{ ...context, output: "json", command: "run" },
			{ client: mockClient() },
			{ ...ARGS, prompt: "" },
		);
		expect(result.exitCode).toBe(2);
		expect(parseLines(out)).toEqual([
			expect.objectContaining({
				type: "error",
				exitCode: 2,
				error: expect.objectContaining({ code: "usage_error" }),
			}),
		]);
	});
});
