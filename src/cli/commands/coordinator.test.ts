import { describe, expect, test } from "bun:test";
import { captureContext, routedClient } from "./coordinator.test-helpers.ts";
import { runCoordinatorList, runCoordinatorShow, runCoordinatorStart } from "./coordinator.ts";

const COORDINATOR = {
	id: "crd_aaaaaaaaaaaa",
	label: "terminal",
	createdAt: "2026-12-07T10:00:00.000Z",
	createdBy: "operator",
};

describe("warren coordinator", () => {
	test("start posts the label and prints {coordinator} as one ndjson line", async () => {
		const { client, requests } = routedClient({
			"POST /coordinators": [201, { coordinator: COORDINATOR }],
		});
		const { context, out } = captureContext();
		const result = await runCoordinatorStart(context, { client }, { label: "x" });
		expect(result.exitCode).toBe(0);
		expect(requests).toEqual([{ method: "POST", path: "/coordinators", body: { label: "x" } }]);
		expect(out).toEqual([`${JSON.stringify({ coordinator: COORDINATOR })}\n`]);
	});

	test("start without a label posts an empty body; pretty prints the ID line", async () => {
		const { client, requests } = routedClient({
			"POST /coordinators": [201, { coordinator: COORDINATOR }],
		});
		const { context, out } = captureContext("pretty");
		await runCoordinatorStart(context, { client }, {});
		expect(requests[0]?.body).toEqual({});
		expect(out.join("")).toBe("crd_aaaaaaaaaaaa  2026-12-07T10:00:00.000Z  terminal\n");
	});

	test("show and list call their routes; list forwards --limit", async () => {
		const { client, requests } = routedClient({
			"GET /coordinators/crd_aaaaaaaaaaaa": [200, { coordinator: COORDINATOR }],
			"GET /coordinators": [200, { coordinators: [COORDINATOR] }],
		});
		const { context, out } = captureContext("json");
		expect(
			(await runCoordinatorShow(context, { client }, { id: "crd_aaaaaaaaaaaa" })).exitCode,
		).toBe(0);
		expect((await runCoordinatorList(context, { client }, { limit: "5" })).exitCode).toBe(0);
		expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([
			"GET /coordinators/crd_aaaaaaaaaaaa",
			"GET /coordinators?limit=5",
		]);
		expect(JSON.parse(out[0] ?? "")).toEqual({ coordinator: COORDINATOR });
		expect(JSON.parse(out[1] ?? "")).toEqual({ coordinators: [COORDINATOR] });
	});

	test("an unknown coordinator exits 1 with the server error on stderr", async () => {
		const { client } = routedClient({});
		const { context, out, err } = captureContext();
		const result = await runCoordinatorShow(context, { client }, { id: "crd_000000000000" });
		expect(result.exitCode).toBe(1);
		expect(out).toEqual([]);
		expect(err.join("")).toContain("not_found");
	});

	test("list refuses a non-positive --limit with exit 2 and no request", async () => {
		const { client, requests } = routedClient({});
		const { context, err } = captureContext();
		for (const limit of ["0", "-1", "x"]) {
			expect((await runCoordinatorList(context, { client }, { limit })).exitCode).toBe(2);
		}
		expect(requests).toEqual([]);
		expect(err.join("")).toContain("--limit must be a positive integer");
	});
});
