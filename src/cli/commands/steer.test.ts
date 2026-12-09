import { describe, expect, test } from "bun:test";
import type { CreateRunInput } from "../../client/types.ts";
import { captureContext, routedClient } from "./coordinator.test-helpers.ts";
import { runRun } from "./run.ts";
import { runSteer, runSteers } from "./steer.ts";

/** `warren steer`, `warren steers` and `warren run --workflow` (docs/design/steering-authority.md). */

const STEER = {
	id: "stc_aaaaaaaaaaaa",
	runId: "run_1",
	sentAt: "2026-12-08T10:00:00.000Z",
	principal: "operator",
	sender: { kind: "operator", name: null, verification: "asserted" },
	kind: "guidance",
	kindSource: "declared",
	body: "go",
	questionId: null,
	workflowId: null,
	runCoordinatorId: null,
	runWorkflowId: null,
	priority: "normal",
	disposition: "delivered",
	messageId: "msg_1",
	grantQuestionId: null,
};
const DELIVERED = { steer: STEER, message: { id: "msg_1" } };
const REFUSED = {
	steer: { ...STEER, kind: "scope-change", disposition: "refused", grantQuestionId: "qst_1" },
	grantRequest: { id: "qst_1" },
};

function records(out: string[]): Array<Record<string, unknown>> {
	return out
		.join("")
		.split("\n")
		.filter((l) => l !== "")
		.map((l) => JSON.parse(l));
}

describe("warren steer", () => {
	test("posts every flag as the API field and exits 0 when delivered", async () => {
		const { client, requests } = routedClient({ "POST /runs/run_1/steer": [200, DELIVERED] });
		const { context, out } = captureContext("json", "steer");
		const result = await runSteer(
			context,
			{ client },
			{
				runId: "run_1",
				message: "go",
				kind: "answer",
				parent: "crd_aaaaaaaaaaaa",
				question: "qst_9",
				workflow: "wf-1",
				priority: "high",
			},
		);
		expect(result.exitCode).toBe(0);
		expect(requests).toEqual([
			{
				method: "POST",
				path: "/runs/run_1/steer",
				body: {
					body: "go",
					kind: "answer",
					coordinatorId: "crd_aaaaaaaaaaaa",
					questionId: "qst_9",
					workflowId: "wf-1",
					priority: "high",
				},
			},
		]);
		expect(records(out)).toEqual([
			{ schema: "warren.cli/v1", type: "result", command: "steer", data: DELIVERED },
		]);
	});

	test("sends no kind without --kind, and reads `-` from stdin", async () => {
		const { client, requests } = routedClient({ "POST /runs/run_1/steer": [200, DELIVERED] });
		const { context } = captureContext();
		const deps = { client, readStdin: async () => "from a pipe\n" };
		const args = { runId: "run_1", message: "-", from: "trent" };
		expect((await runSteer(context, deps, args)).exitCode).toBe(0);
		expect(requests[0]?.body).toEqual({ body: "from a pipe\n", fromActor: "trent" });
	});

	test("prints the refusal and exits 1 for a scope change", async () => {
		const { client } = routedClient({ "POST /runs/run_1/steer": [200, REFUSED] });
		const { context, out } = captureContext("pretty");
		const result = await runSteer(
			context,
			{ client },
			{ runId: "run_1", message: "bigger", kind: "scope-change" },
		);
		expect(result.exitCode).toBe(1);
		expect(out.join("")).toContain("scope change refused; grant request qst_1");
		const json = captureContext("json", "steer");
		const again = await runSteer(
			json.context,
			{ client },
			{ runId: "run_1", message: "bigger", kind: "scope-change" },
		);
		expect(again.exitCode).toBe(1);
		expect(records(json.out)).toEqual([
			{ schema: "warren.cli/v1", type: "result", command: "steer", data: REFUSED },
		]);
	});

	test("refuses bad flag combinations with exit 2 and no request", async () => {
		const { client, requests } = routedClient({});
		const bad = [
			{ kind: "nope" },
			{ priority: "CRITICAL" },
			{ parent: "crd_aaaaaaaaaaaa" },
			{ parent: "crd_aaaaaaaaaaaa", kind: "guidance", from: "me" },
		];
		for (const flags of bad) {
			const { context, out } = captureContext("json", "steer");
			const result = await runSteer(
				context,
				{ client },
				{ runId: "run_1", message: "x", ...flags },
			);
			expect(result.exitCode).toBe(2);
			expect(records(out)[0]).toMatchObject({ type: "error", exitCode: 2 });
		}
		const { context } = captureContext();
		expect((await runSteer(context, { client }, { runId: "run_1", message: " " })).exitCode).toBe(
			2,
		);
		expect((await runSteer(context, { client }, { runId: "", message: "x" })).exitCode).toBe(2);
		expect(requests).toEqual([]);
	});

	test("a server refusal is one error record with the server's code", async () => {
		const { client } = routedClient({
			"POST /runs/run_1/steer": [
				409,
				{ error: { code: "steer_not_coordinator_worker", message: "not its worker" } },
			],
		});
		const { context, out } = captureContext("json", "steer");
		const args = { runId: "run_1", message: "x", kind: "guidance", parent: "crd_aaaaaaaaaaaa" };
		const result = await runSteer(context, { client }, args);
		expect(result.exitCode).toBe(1);
		const [record, ...rest] = records(out);
		expect(rest).toEqual([]);
		expect(record).toMatchObject({ type: "error", command: "steer", exitCode: 1 });
		expect(record?.error).toMatchObject({ code: "steer_not_coordinator_worker" });
	});
});

describe("warren steers", () => {
	test("prints the records, as json and as a table", async () => {
		const { client, requests } = routedClient({
			"GET /runs/run_1/steers": [200, { steers: [STEER] }],
		});
		const json = captureContext("json", "steers");
		expect((await runSteers(json.context, { client }, { runId: "run_1" })).exitCode).toBe(0);
		expect(records(json.out)).toEqual([
			{ schema: "warren.cli/v1", type: "result", command: "steers", data: { steers: [STEER] } },
		]);
		const pretty = captureContext("pretty");
		await runSteers(pretty.context, { client }, { runId: "run_1" });
		expect(pretty.out.join("")).toContain("stc_aaaaaaaaaaaa");
		expect(pretty.out.join("")).toContain("operator");
		expect(requests.map((r) => r.path)).toEqual(["/runs/run_1/steers", "/runs/run_1/steers"]);
		const empty = routedClient({ "GET /runs/run_2/steers": [200, { steers: [] }] });
		const none = captureContext("pretty");
		await runSteers(none.context, { client: empty.client }, { runId: "run_2" });
		expect(none.out.join("")).toBe("(no steers)\n");
		expect((await runSteers(none.context, { client }, { runId: "" })).exitCode).toBe(2);
	});
});

describe("warren run --workflow", () => {
	test("sends workflowId only when --workflow is given", async () => {
		const ROW = { id: "run_9", agentName: "a", projectId: "p", state: "succeeded" };
		async function dispatched(workflowId?: string): Promise<CreateRunInput | undefined> {
			const { client, requests } = routedClient({
				"POST /runs": [201, { run: ROW, sandbox: { id: "bur_1", workspacePath: "" } }],
				"GET /runs/run_9": [200, { run: ROW }],
			});
			const args = { agent: "a", project: "p", prompt: "go" };
			await runRun(
				captureContext("json").context,
				{ client, waitForRunOptions: { timeoutMs: 1_000, intervalMs: 1 } },
				workflowId !== undefined ? { ...args, workflowId } : args,
			);
			return requests.find((r) => r.method === "POST")?.body as CreateRunInput | undefined;
		}
		expect((await dispatched("wf-7"))?.workflowId).toBe("wf-7");
		expect(Object.keys((await dispatched()) ?? {})).not.toContain("workflowId");
	});
});
