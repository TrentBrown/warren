import { describe, expect, test } from "bun:test";
import { runsQuery } from "./client-helpers.ts";
import {
	createCoordinator,
	getCoordinator,
	listCoordinatorRuns,
	listCoordinators,
	WarrenClient,
} from "./index.ts";
import { jsonResponse, stub } from "./test-helpers.ts";

/** A client whose fetch records each request and answers `{}` with 200. */
function recording(): {
	client: WarrenClient;
	seen: { url: string; method: string; body: string | undefined }[];
} {
	const seen: { url: string; method: string; body: string | undefined }[] = [];
	const fetch = stub(async (input, init) => {
		seen.push({
			url: String(input),
			method: init?.method ?? "GET",
			body: init?.body as string | undefined,
		});
		return jsonResponse(200, {});
	});
	return { client: new WarrenClient({ config: { baseUrl: "https://w.local" }, fetch }), seen };
}

describe("coordinator SDK calls (docs/design/coordinators.md)", () => {
	test("create, get, list and the worker list hit their routes", async () => {
		const { client, seen } = recording();
		await createCoordinator(client, { label: "terminal" });
		await createCoordinator(client);
		await getCoordinator(client, "crd_aaaaaaaaaaaa");
		await listCoordinators(client);
		await listCoordinators(client, { limit: 5 });
		await listCoordinatorRuns(client, "crd_aaaaaaaaaaaa");
		await listCoordinatorRuns(client, "crd_aaaaaaaaaaaa", { changedSince: "c1.AA-_" });
		expect(seen.map((r) => `${r.method} ${r.url} ${r.body ?? ""}`)).toEqual([
			'POST https://w.local/coordinators {"label":"terminal"}',
			"POST https://w.local/coordinators {}",
			"GET https://w.local/coordinators/crd_aaaaaaaaaaaa ",
			"GET https://w.local/coordinators ",
			"GET https://w.local/coordinators?limit=5 ",
			"GET https://w.local/coordinators/crd_aaaaaaaaaaaa/runs ",
			"GET https://w.local/coordinators/crd_aaaaaaaaaaaa/runs?changedSince=c1.AA-_ ",
		]);
	});

	test("dispatch forwards coordinatorId only when given", async () => {
		const { client, seen } = recording();
		await client.dispatch({ agent: "a", project: "p", prompt: "go", coordinatorId: "crd_x" });
		await client.dispatch({ agent: "a", project: "p", prompt: "go" });
		expect(JSON.parse(seen[0]?.body ?? "{}").coordinatorId).toBe("crd_x");
		expect(Object.keys(JSON.parse(seen[1]?.body ?? "{}"))).not.toContain("coordinatorId");
	});

	test("listRuns forwards project, agent and limit filters", async () => {
		const { client, seen } = recording();
		await client.listRuns();
		await client.listRuns({ project: "prj_1", limit: 10 });
		await client.listRuns({ agent: "claude-code" });
		expect(seen.map((r) => r.url)).toEqual([
			"https://w.local/runs",
			"https://w.local/runs?project=prj_1&limit=10",
			"https://w.local/runs?agent=claude-code",
		]);
		expect(runsQuery({})).toBe("");
	});
});
