/**
 * Coordinator routes over a real server (docs/design/coordinators.md):
 * create, show, list, the worker list with its change cursor, and the route
 * policies under token and public auth.
 */

import { afterEach, describe, expect, test } from "bun:test";
import {
	type CoordinatorServer,
	call,
	coordinatorAuth,
	dispatch,
	OPERATOR_HEADERS,
	startCoordinator,
	startCoordinatorServer,
} from "./coordinators.test-helpers.ts";
import { API_ROUTE_POLICIES } from "./route-table.ts";

const COORDINATOR_ID_RE = /^crd_[0-9a-hjkmnp-tv-z]{12}$/;
const SUMMARY_KEYS = [
	"agentName",
	"attention",
	"branch",
	"costUsd",
	"createdAt",
	"endedAt",
	"failureReason",
	"id",
	"prState",
	"prUrl",
	"projectId",
	"startedAt",
	"state",
	"steers",
];

let server: CoordinatorServer | null = null;

afterEach(async () => {
	await server?.stop();
	server = null;
});

async function boot(kind: "none" | "token" | "public" = "none"): Promise<CoordinatorServer> {
	server = await startCoordinatorServer(coordinatorAuth(kind));
	return server;
}

describe("coordinator route policies", () => {
	test("create is dispatch and every read is readOperator", () => {
		const policies = API_ROUTE_POLICIES.filter((r) => r.pattern.startsWith("/coordinators")).map(
			(r) => `${r.method} ${r.pattern} ${r.policy}`,
		);
		expect(policies.sort()).toEqual(
			[
				"POST /coordinators dispatch",
				"GET /coordinators readOperator",
				"GET /coordinators/:id readOperator",
				"GET /coordinators/:id/runs readOperator",
			].sort(),
		);
	});

	const ROUTES: [string, string][] = [
		["POST", "/coordinators"],
		["GET", "/coordinators"],
		["GET", "/coordinators/crd_000000000000"],
		["GET", "/coordinators/crd_000000000000/runs"],
	];

	test("no credential under token auth is 401 on every route", async () => {
		const { base } = await boot("token");
		for (const [method, path] of ROUTES) {
			const reply = await call(base, path, { method });
			expect(`${method} ${path} ${reply.status}`).toBe(`${method} ${path} 401`);
		}
	});

	test("a public spectator is 403 on every route", async () => {
		const { base } = await boot("public");
		for (const [method, path] of ROUTES) {
			const reply = await call(base, path, { method });
			expect(`${method} ${path} ${reply.status}`).toBe(`${method} ${path} 403`);
		}
	});

	test("the operator token reaches every route", async () => {
		const s = await boot("public");
		const id = await startCoordinator(s, OPERATOR_HEADERS);
		expect((await call(s.base, "/coordinators", { headers: OPERATOR_HEADERS })).status).toBe(200);
		expect((await call(s.base, `/coordinators/${id}`, { headers: OPERATOR_HEADERS })).status).toBe(
			200,
		);
		const runs = await call(s.base, `/coordinators/${id}/runs`, { headers: OPERATOR_HEADERS });
		expect(runs.status).toBe(200);
	});
});

describe("POST /coordinators and reads", () => {
	test("creates with no body, {} and a 200-character label", async () => {
		const s = await boot();
		for (const body of [undefined, {}, { label: "x".repeat(200) }]) {
			const reply = await call(s.base, "/coordinators", { method: "POST", body });
			expect(reply.status).toBe(201);
			const coordinator = reply.body.coordinator as Record<string, unknown>;
			expect(Object.keys(coordinator).sort()).toEqual(["createdAt", "createdBy", "id", "label"]);
			expect(coordinator.id).toMatch(COORDINATOR_ID_RE);
			expect(coordinator.createdBy).toBe("operator");
			const shown = await call(s.base, `/coordinators/${coordinator.id}`);
			expect(shown).toEqual({ status: 200, body: { coordinator } });
		}
	});

	test("refuses a bad label with 400 and stores nothing", async () => {
		const s = await boot();
		for (const body of [{ label: "" }, { label: "x".repeat(201) }, { label: 3 }, { label: null }]) {
			const reply = await call(s.base, "/coordinators", { method: "POST", body });
			expect(reply.status).toBe(400);
		}
		expect((await call(s.base, "/coordinators")).body).toEqual({ coordinators: [] });
	});

	test("lists newest first, defaults to 50 and refuses limit 0 and 501", async () => {
		const s = await boot();
		const ids: string[] = [];
		for (let i = 0; i < 51; i++) ids.push(await startCoordinator(s));
		const all = (await call(s.base, "/coordinators")).body.coordinators as { id: string }[];
		expect(all).toHaveLength(50);
		expect(all[0]?.id).toBe(ids[50]);
		const two = (await call(s.base, "/coordinators?limit=2")).body.coordinators as {
			id: string;
		}[];
		expect(two.map((c) => c.id)).toEqual(ids.slice(49).reverse());
		expect((await call(s.base, "/coordinators?limit=0")).status).toBe(400);
		expect((await call(s.base, "/coordinators?limit=501")).status).toBe(400);
	});

	test("an unknown coordinator is 404", async () => {
		const s = await boot();
		expect((await call(s.base, "/coordinators/crd_000000000000")).status).toBe(404);
		expect((await call(s.base, "/coordinators/crd_000000000000/runs")).status).toBe(404);
	});
});

describe("GET /coordinators/:id/runs", () => {
	test("lists only this coordinator's workers, oldest first, with summary keys", async () => {
		const s = await boot();
		const a = await startCoordinator(s);
		const b = await startCoordinator(s);
		const first = await dispatch(s, { coordinatorId: a });
		await dispatch(s, { coordinatorId: b });
		await dispatch(s);
		const second = await dispatch(s, { coordinatorId: a });
		const third = await dispatch(s, { coordinatorId: a });
		const reply = await call(s.base, `/coordinators/${a}/runs`);
		expect(reply.status).toBe(200);
		const runs = reply.body.runs as Record<string, unknown>[];
		expect(runs.map((r) => r.id)).toEqual([
			(first.body.run as { id: string }).id,
			(second.body.run as { id: string }).id,
			(third.body.run as { id: string }).id,
		]);
		for (const run of runs) expect(Object.keys(run).sort()).toEqual(SUMMARY_KEYS);
		expect(reply.body.coordinatorId).toBe(a);
		expect(reply.body.total).toBe(3);
		expect(String(reply.body.cursor)).toStartWith("c1.");
	});

	test("an empty coordinator returns no runs; its cursor lists nothing", async () => {
		const s = await boot();
		const id = await startCoordinator(s);
		const reply = await call(s.base, `/coordinators/${id}/runs`);
		expect(reply.body).toEqual({
			coordinatorId: id,
			runs: [],
			total: 0,
			needsAttention: 0,
			cursor: "c1.",
		});
		const again = await call(s.base, `/coordinators/${id}/runs?changedSince=c1.`);
		expect(again.body.runs).toEqual([]);
	});

	test("changedSince lists only new and changed workers; a malformed cursor is 400", async () => {
		const s = await boot();
		const id = await startCoordinator(s);
		const one = (await dispatch(s, { coordinatorId: id })).body.run as { id: string };
		const { cursor } = (await call(s.base, `/coordinators/${id}/runs`)).body as {
			cursor: string;
		};
		const path = `/coordinators/${id}/runs?changedSince=${cursor}`;
		expect((await call(s.base, path)).body.runs).toEqual([]);
		await s.repos.runs.markRunning(one.id);
		const two = (await dispatch(s, { coordinatorId: id })).body.run as { id: string };
		const changed = (await call(s.base, path)).body.runs as { id: string }[];
		expect(changed.map((r) => r.id)).toEqual([one.id, two.id]);
		for (const bad of ["AAAA", "c1.***", "c1.x", `c1.${Buffer.alloc(7).toString("base64url")}`]) {
			const reply = await call(s.base, `/coordinators/${id}/runs?changedSince=${bad}`);
			expect(`${bad} ${reply.status}`).toBe(`${bad} 400`);
		}
	});
});
