/**
 * `POST /runs` `coordinatorId` (docs/design/coordinators.md): the tag is
 * recorded on the run and shown to operators only; malformed, unknown and
 * full coordinators are refused before anything is spawned; continue,
 * replicate and rescue dispatches carry only the coordinator they state.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { COORDINATOR_WORKER_LIMIT } from "../../core/wire-coordinator.ts";
import {
	type CoordinatorServer,
	call,
	coordinatorAuth,
	dispatch,
	OPERATOR_HEADERS,
	startCoordinator,
	startCoordinatorServer,
} from "./coordinators.test-helpers.ts";

let server: CoordinatorServer | null = null;

afterEach(async () => {
	await server?.stop();
	server = null;
});

async function boot(kind: "none" | "public" = "none"): Promise<CoordinatorServer> {
	server = await startCoordinatorServer(coordinatorAuth(kind));
	return server;
}

function runId(reply: { body: Record<string, unknown> }): string {
	const run = reply.body.run as { id?: string } | undefined;
	if (run?.id === undefined) throw new Error(`no run in ${JSON.stringify(reply.body)}`);
	return run.id;
}

async function runCount(s: CoordinatorServer): Promise<number> {
	return (await s.repos.runs.listAll({ limit: 1000, offset: 0 })).length;
}

function spawnCalls(s: CoordinatorServer): number {
	return s.providerCalls.filter((c) => c.method === "POST").length;
}

describe("POST /runs coordinatorId", () => {
	test("an untagged dispatch still succeeds and records null", async () => {
		const s = await boot();
		const reply = await dispatch(s);
		expect(reply.status).toBe(201);
		expect((await s.repos.runs.require(runId(reply))).coordinatorId).toBeNull();
	});

	test("records the coordinator; operators see it, spectators do not", async () => {
		const s = await boot("public");
		const id = await startCoordinator(s, OPERATOR_HEADERS);
		const reply = await dispatch(s, { coordinatorId: id }, OPERATOR_HEADERS);
		expect(reply.status).toBe(201);
		const run = runId(reply);
		expect((await s.repos.runs.require(run)).coordinatorId).toBe(id);
		const operator = await call(s.base, `/runs/${run}`, { headers: OPERATOR_HEADERS });
		expect((operator.body.run as Record<string, unknown>).coordinatorId).toBe(id);
		const spectator = await call(s.base, `/runs/${run}`);
		expect(spectator.status).toBe(200);
		expect(Object.keys(spectator.body.run as object)).not.toContain("coordinatorId");
		const list = await call(s.base, "/runs");
		for (const row of list.body.runs as object[]) {
			expect(Object.keys(row)).not.toContain("coordinatorId");
		}
	});

	test("malformed is 400, unknown is 404, full is 409; none creates a run or spawns", async () => {
		const s = await boot();
		const full = await startCoordinator(s);
		for (let i = 0; i < COORDINATOR_WORKER_LIMIT; i++) {
			await s.repos.runs.create({
				agentName: "refactor-bot",
				projectId: s.projectId,
				prompt: "p",
				renderedAgentJson: {},
				trigger: "cli",
				coordinatorId: full,
			});
		}
		const before = await runCount(s);
		const cases: [unknown, number, string][] = [
			["crd_short", 400, "validation_error"],
			[null, 400, "validation_error"],
			[17, 400, "validation_error"],
			["crd_000000000000", 404, "not_found"],
			[full, 409, "coordinator_worker_limit"],
		];
		for (const [coordinatorId, status, code] of cases) {
			const reply = await dispatch(s, { coordinatorId });
			expect(`${String(coordinatorId)} ${reply.status}`).toBe(`${String(coordinatorId)} ${status}`);
			expect(JSON.stringify(reply.body)).toContain(code);
		}
		expect(await runCount(s)).toBe(before);
		expect(spawnCalls(s)).toBe(0);
	});
});

describe("clone dispatches and the coordinator tag", () => {
	async function taggedSource(s: CoordinatorServer, coordinatorId: string): Promise<string> {
		const source = await s.repos.runs.create({
			agentName: "refactor-bot",
			projectId: s.projectId,
			prompt: "first pass",
			renderedAgentJson: {
				name: "refactor-bot",
				version: 1,
				sections: { system: "x" },
				frontmatter: {},
			},
			trigger: "manual",
			coordinatorId,
		});
		await s.repos.runs.setSalvage(source.id, {
			rescueRef: `warren/rescue/${source.id}`,
			bundlePath: null,
		});
		return source.id;
	}

	const KINDS: [string, (source: string) => Record<string, unknown>][] = [
		["continue", (source) => ({ continueFromRunId: source, prompt: "follow up" })],
		["replicate", (source) => ({ cloneFromRunId: source })],
		["rescue", (source) => ({ rescueFromRunId: source })],
	];

	for (const [kind, body] of KINDS) {
		test(`${kind} without coordinatorId records null; with one records it`, async () => {
			const s = await boot();
			const tag = await startCoordinator(s);
			const other = await startCoordinator(s);
			const source = await taggedSource(s, tag);
			const bare = { ...body(source) };
			if (kind !== "continue") {
				for (const key of ["agent", "project", "prompt"]) bare[key] = undefined;
			}
			const untagged = await call(s.base, "/runs", {
				method: "POST",
				body: kind === "continue" ? { ...bare, agent: "refactor-bot", project: s.projectId } : bare,
			});
			expect(untagged.status).toBe(201);
			expect((await s.repos.runs.require(runId(untagged))).coordinatorId).toBeNull();
			const tagged = await call(s.base, "/runs", {
				method: "POST",
				body: {
					...(kind === "continue"
						? { ...bare, agent: "refactor-bot", project: s.projectId }
						: bare),
					coordinatorId: other,
				},
			});
			expect(tagged.status).toBe(201);
			expect((await s.repos.runs.require(runId(tagged))).coordinatorId).toBe(other);
		});
	}
});
