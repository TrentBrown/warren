import { describe, expect, test } from "bun:test";
import { captureContext, routedClient } from "./coordinator.test-helpers.ts";
import { resolveWaitRequest, runWaitParent } from "./wait-parent.ts";

const ID = "crd_aaaaaaaaaaaa";
const WORKER = {
	id: "run_1",
	agentName: "claude-code",
	projectId: "prj_1",
	state: "failed",
	failureReason: "timed_out",
	prUrl: null,
	prState: null,
	branch: null,
	costUsd: null,
	createdAt: 1,
	startedAt: null,
	endedAt: "2026-12-07T10:00:00.000Z",
	attention: ["failed"],
	steers: [],
};
const CHANGED = {
	coordinatorId: ID,
	runs: [WORKER],
	total: 2,
	needsAttention: 1,
	cursor: "c1.BBBBBBBBBBB",
};
const QUIET = {
	coordinatorId: ID,
	runs: [],
	total: 2,
	needsAttention: 0,
	cursor: "c1.AAAAAAAAAAA",
};

describe("wait --timeout grammar", () => {
	const parentTimeout = (timeout: string) => {
		const request = resolveWaitRequest(undefined, { parent: ID, timeout });
		return typeof request === "string" ? null : request.timeoutMs;
	};

	test("reads durations and bare seconds", () => {
		expect(parentTimeout("90s")).toBe(90_000);
		expect(parentTimeout("10m")).toBe(600_000);
		expect(parentTimeout("1h30m")).toBe(5_400_000);
		expect(parentTimeout("30")).toBe(30_000);
		expect(parentTimeout("1.5")).toBe(1_500);
		expect(parentTimeout("1e3")).toBe(1_000_000);
		expect(parentTimeout(".5")).toBe(500);
	});

	test("refuses zero, negatives and junk", () => {
		for (const raw of ["0", "0s", "-5", "ten", "", "5x"]) expect(parentTimeout(raw)).toBeNull();
	});
});

describe("resolveWaitRequest", () => {
	test("--parent defaults to 30 minutes and forwards --changed-since", () => {
		expect(resolveWaitRequest(undefined, { parent: ID })).toEqual({
			kind: "parent",
			parent: ID,
			timeoutMs: 1_800_000,
		});
		expect(
			resolveWaitRequest(undefined, { parent: ID, changedSince: "c1.x", timeout: "24h" }),
		).toEqual({
			kind: "parent",
			parent: ID,
			changedSince: "c1.x",
			timeoutMs: 86_400_000,
		});
	});

	test("the run form accepts a duration and keeps its default", () => {
		expect(resolveWaitRequest("run_1", { timeout: "2m" })).toEqual({
			kind: "run",
			runId: "run_1",
			timeoutMs: 120_000,
		});
		expect(resolveWaitRequest("run_1", {})).toEqual({ kind: "run", runId: "run_1" });
	});

	test("misuse is a usage error", () => {
		const misuse: [string | undefined, Parameters<typeof resolveWaitRequest>[1]][] = [
			["run_1", { parent: ID }],
			[undefined, {}],
			["run_1", { changedSince: "c1.x" }],
			[undefined, { parent: ID, summary: true }],
			[undefined, { parent: ID, timeout: "0" }],
			[undefined, { parent: ID, timeout: "25h" }],
			[undefined, { parent: "" }],
		];
		for (const [runId, flags] of misuse) {
			expect(typeof resolveWaitRequest(runId, flags)).toBe("string");
		}
	});
});

describe("warren wait --parent", () => {
	test("a change prints the worker-list body with timedOut false and exits 0", async () => {
		const { client, requests } = routedClient({ [`GET /coordinators/${ID}/runs`]: [200, CHANGED] });
		const { context, out } = captureContext("json", "wait");
		const result = await runWaitParent(
			context,
			{ client },
			{ kind: "parent", parent: ID, changedSince: "c1.AAAAAAAAAAA", timeoutMs: 60_000 },
		);
		expect(result.exitCode).toBe(0);
		expect(requests.map((r) => r.path)).toEqual([
			`/coordinators/${ID}/runs?changedSince=c1.AAAAAAAAAAA`,
		]);
		const records = out
			.join("")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line));
		expect(records).toEqual([
			{
				schema: "warren.cli/v1",
				type: "result",
				command: "wait",
				data: { ...CHANGED, timedOut: false },
			},
		]);
	});

	test("a timeout prints runs [], timedOut true and the cursor, and exits 0", async () => {
		const { client } = routedClient({ [`GET /coordinators/${ID}/runs`]: [200, QUIET] });
		const { context, out } = captureContext("json", "wait");
		const result = await runWaitParent(
			context,
			{ client },
			{ kind: "parent", parent: ID, timeoutMs: 1 },
		);
		expect(result.exitCode).toBe(0);
		const records = out
			.join("")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line));
		expect(records.length).toBe(1);
		expect(records[0]).toMatchObject({
			type: "result",
			data: { coordinatorId: ID, runs: [], timedOut: true, cursor: QUIET.cursor },
		});
	});

	test("pretty mode shows the attention column, or no change within the budget", async () => {
		const changed = routedClient({ [`GET /coordinators/${ID}/runs`]: [200, CHANGED] });
		const a = captureContext("pretty");
		await runWaitParent(
			a.context,
			{ client: changed.client },
			{ kind: "parent", parent: ID, changedSince: "c1.x", timeoutMs: 60_000 },
		);
		expect(a.out.join("")).toMatch(/run_1\s+failed\s+failed\s+0\s+claude-code/);

		const quiet = routedClient({ [`GET /coordinators/${ID}/runs`]: [200, QUIET] });
		const b = captureContext("pretty");
		await runWaitParent(
			b.context,
			{ client: quiet.client },
			{ kind: "parent", parent: ID, timeoutMs: 1 },
		);
		expect(b.out.join("")).toContain("no change within 0.001s");
		expect(b.out.join("")).toContain(`cursor: ${QUIET.cursor}`);
	});

	test("an unknown coordinator is one error record and exit 1", async () => {
		const { client } = routedClient({});
		const { context, out } = captureContext("json", "wait");
		const result = await runWaitParent(
			context,
			{ client },
			{ kind: "parent", parent: ID, changedSince: "c1.x", timeoutMs: 60_000 },
		);
		expect(result.exitCode).toBe(1);
		const records = out
			.join("")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line));
		expect(records).toHaveLength(1);
		expect(records[0]).toMatchObject({ type: "error", exitCode: 1, error: { code: "not_found" } });
	});
});
