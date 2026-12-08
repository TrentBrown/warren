import { describe, expect, test } from "bun:test";
import type { CreateRunInput } from "../../client/index.ts";
import { captureContext, routedClient } from "./coordinator.test-helpers.ts";
import { runRun } from "./run.ts";
import { runRuns } from "./runs.ts";

const WORKERS = {
	coordinatorId: "crd_aaaaaaaaaaaa",
	runs: [
		{
			id: "run_1",
			agentName: "claude-code",
			projectId: "prj_1",
			state: "running",
			failureReason: null,
			prUrl: null,
			prState: null,
			branch: null,
			costUsd: null,
			createdAt: 1,
			startedAt: null,
			endedAt: null,
			attention: ["stalled"],
			steers: [],
		},
	],
	total: 1,
	needsAttention: 1,
	cursor: "c1.AAAAAAAAAAA",
};
const LIST = { runs: [], total: 0, costPricedCount: 0, limit: 100, offset: 0 };
const ROUTES = {
	"GET /coordinators/crd_aaaaaaaaaaaa/runs": [200, WORKERS],
	"GET /runs": [200, LIST],
} as const;

describe("warren runs --parent", () => {
	test("prints the worker-list body as one compact ndjson line", async () => {
		const { client, requests } = routedClient(ROUTES);
		const { context, out } = captureContext();
		const result = await runRuns(context, { client }, { parent: "crd_aaaaaaaaaaaa" });
		expect(result.exitCode).toBe(0);
		expect(requests.map((r) => r.path)).toEqual(["/coordinators/crd_aaaaaaaaaaaa/runs"]);
		expect(out).toEqual([`${JSON.stringify(WORKERS)}\n`]);
	});

	test("forwards --changed-since as changedSince", async () => {
		const { client, requests } = routedClient(ROUTES);
		const { context } = captureContext();
		await runRuns(
			context,
			{ client },
			{ parent: "crd_aaaaaaaaaaaa", changedSince: "c1.AA-_AAAAAAA" },
		);
		expect(requests[0]?.path).toBe(
			"/coordinators/crd_aaaaaaaaaaaa/runs?changedSince=c1.AA-_AAAAAAA",
		);
	});

	test("pretty mode prints a table and the next cursor", async () => {
		const { client } = routedClient(ROUTES);
		const { context, out } = captureContext("pretty");
		await runRuns(context, { client }, { parent: "crd_aaaaaaaaaaaa" });
		const text = out.join("");
		expect(text).toContain("coordinator crd_aaaaaaaaaaaa: 1 listed of 1, 1 need attention");
		expect(text).toMatch(/\battention\b/);
		expect(text).toMatch(/run_1\s+running\s+stalled\s+0\s+claude-code\s+prj_1/);
		expect(text).toContain("cursor: c1.AAAAAAAAAAA");
	});

	test("an unknown coordinator exits 1 with the server error on stderr", async () => {
		const { client } = routedClient({});
		const { context, out, err } = captureContext();
		const result = await runRuns(context, { client }, { parent: "crd_000000000000" });
		expect(result.exitCode).toBe(1);
		expect(out).toEqual([]);
		expect(err.join("")).toContain("not_found");
	});

	test("misuse exits 2 before any request", async () => {
		const { client, requests } = routedClient(ROUTES);
		const cases = [
			{ changedSince: "c1." },
			{ parent: "crd_aaaaaaaaaaaa", project: "prj_1" },
			{ parent: "crd_aaaaaaaaaaaa", agent: "claude-code" },
			{ parent: "crd_aaaaaaaaaaaa", limit: "10" },
			{ limit: "0" },
			{ project: "prj_1", agent: "claude-code" },
		];
		for (const args of cases) {
			const { context, out } = captureContext();
			expect((await runRuns(context, { client }, args)).exitCode).toBe(2);
			expect(out).toEqual([]);
		}
		expect(requests).toEqual([]);
	});
});

describe("warren runs without --parent", () => {
	test("calls GET /runs forwarding --project, --agent and --limit", async () => {
		const { client, requests } = routedClient(ROUTES);
		const { context, out } = captureContext();
		await runRuns(context, { client }, {});
		await runRuns(context, { client }, { project: "prj_1", limit: "10" });
		await runRuns(context, { client }, { agent: "claude-code" });
		expect(requests.map((r) => r.path)).toEqual([
			"/runs",
			"/runs?project=prj_1&limit=10",
			"/runs?agent=claude-code",
		]);
		expect(JSON.parse(out[0] ?? "")).toEqual(LIST);
	});
});

describe("warren run --parent", () => {
	const ROW = { id: "run_9", agentName: "a", projectId: "p", state: "succeeded" };

	async function dispatched(coordinatorId?: string): Promise<CreateRunInput | undefined> {
		const { client, requests } = routedClient({
			"POST /runs": [201, { run: ROW, sandbox: { id: "bur_1", workspacePath: "" } }],
			"GET /runs/run_9": [200, { run: ROW }],
		});
		const { context } = captureContext("json");
		const args = { agent: "a", project: "p", prompt: "go" };
		await runRun(
			context,
			{ client, waitForRunOptions: { timeoutMs: 1_000, intervalMs: 1 } },
			coordinatorId !== undefined ? { ...args, coordinatorId } : args,
		);
		return requests.find((r) => r.method === "POST")?.body as CreateRunInput | undefined;
	}

	test("sends coordinatorId only when --parent is given", async () => {
		expect((await dispatched("crd_aaaaaaaaaaaa"))?.coordinatorId).toBe("crd_aaaaaaaaaaaa");
		expect(Object.keys((await dispatched()) ?? {})).not.toContain("coordinatorId");
	});
});

describe("--json (warren.cli/v1, warren#22)", () => {
	function records(out: string[]): Array<Record<string, unknown>> {
		return out
			.join("")
			.split("\n")
			.filter((l) => l !== "")
			.map((l) => JSON.parse(l));
	}

	test("runs, runs --parent and the coordinator commands print one result record", async () => {
		const COORDINATOR = {
			id: "crd_aaaaaaaaaaaa",
			label: null,
			createdAt: "t",
			createdBy: "operator",
		};
		const { client } = routedClient({
			...ROUTES,
			"POST /coordinators": [201, { coordinator: COORDINATOR }],
			"GET /coordinators/crd_aaaaaaaaaaaa": [200, { coordinator: COORDINATOR }],
			"GET /coordinators": [200, { coordinators: [COORDINATOR] }],
		});
		const { runCoordinatorList, runCoordinatorShow, runCoordinatorStart } = await import(
			"./coordinator.ts"
		);
		const cases: [
			string,
			(ctx: ReturnType<typeof captureContext>["context"]) => Promise<unknown>,
			unknown,
		][] = [
			["runs", (ctx) => runRuns(ctx, { client }, { parent: "crd_aaaaaaaaaaaa" }), WORKERS],
			["runs", (ctx) => runRuns(ctx, { client }, {}), LIST],
			[
				"coordinator start",
				(ctx) => runCoordinatorStart(ctx, { client }, {}),
				{ coordinator: COORDINATOR },
			],
			[
				"coordinator show",
				(ctx) => runCoordinatorShow(ctx, { client }, { id: "crd_aaaaaaaaaaaa" }),
				{ coordinator: COORDINATOR },
			],
			[
				"coordinator list",
				(ctx) => runCoordinatorList(ctx, { client }, {}),
				{ coordinators: [COORDINATOR] },
			],
		];
		for (const [command, run, data] of cases) {
			const { context, out } = captureContext("json", command);
			await run(context);
			expect(records(out)).toEqual([{ schema: "warren.cli/v1", type: "result", command, data }]);
		}
	});

	test("an unknown coordinator is one error record with code and message, exit 1", async () => {
		const { client } = routedClient({});
		const { context, out } = captureContext("json", "runs");
		const result = await runRuns(context, { client }, { parent: "crd_000000000000" });
		expect(result.exitCode).toBe(1);
		const [record, ...rest] = records(out);
		expect(rest).toEqual([]);
		expect(record).toMatchObject({ type: "error", command: "runs", exitCode: 1 });
		const error = record?.error as { code?: unknown; message?: unknown };
		expect(error.code).toBe("not_found");
		expect(typeof error.message).toBe("string");
	});

	test("a usage error is one error record (usage_error, exit 2) and sends no request", async () => {
		const { client, requests } = routedClient(ROUTES);
		const { context, out } = captureContext("json", "runs");
		expect((await runRuns(context, { client }, { changedSince: "c1.x" })).exitCode).toBe(2);
		expect(records(out)).toEqual([
			expect.objectContaining({
				type: "error",
				exitCode: 2,
				error: expect.objectContaining({
					code: "usage_error",
					message: "--changed-since requires --parent",
				}),
			}),
		]);
		expect(requests).toEqual([]);
	});
});
