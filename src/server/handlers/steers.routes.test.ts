/**
 * The steering-authority HTTP surface (docs/design/steering-authority.md):
 * `POST /runs/:id/steer` status codes and bodies, `GET /runs/:id/steers`,
 * and the dispatch-time `workflowId` tag on `POST /runs`.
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

let server: CoordinatorServer | null = null;

afterEach(async () => {
	await server?.stop();
	server = null;
});

async function boot(kind: "none" | "public" = "none"): Promise<CoordinatorServer> {
	server = await startCoordinatorServer(coordinatorAuth(kind));
	return server;
}

async function worker(
	s: CoordinatorServer,
	extra: Record<string, unknown> = {},
	headers: Record<string, string> = {},
): Promise<string> {
	const reply = await dispatch(s, extra, headers);
	const id = (reply.body.run as { id?: string } | undefined)?.id;
	if (reply.status !== 201 || id === undefined) {
		throw new Error(`dispatch failed: ${reply.status} ${JSON.stringify(reply.body)}`);
	}
	return id;
}

function steer(
	s: CoordinatorServer,
	runId: string,
	body: Record<string, unknown>,
	headers: Record<string, string> = {},
) {
	return call(s.base, `/runs/${runId}/steer`, { method: "POST", body, headers });
}

describe("POST /runs workflowId", () => {
	test("records the tag; operators see it, spectators do not", async () => {
		const s = await boot("public");
		const run = await worker(s, { workflowId: "wf-gatereeve-1" }, OPERATOR_HEADERS);
		expect((await s.repos.runs.require(run)).workflowId).toBe("wf-gatereeve-1");
		const operator = await call(s.base, `/runs/${run}`, { headers: OPERATOR_HEADERS });
		expect((operator.body.run as Record<string, unknown>).workflowId).toBe("wf-gatereeve-1");
		const spectator = await call(s.base, `/runs/${run}`);
		expect(Object.keys(spectator.body.run as object)).not.toContain("workflowId");
	});

	test("an untagged dispatch records null; a null or oversized tag is 400 and creates nothing", async () => {
		const s = await boot();
		expect((await s.repos.runs.require(await worker(s))).workflowId).toBeNull();
		for (const workflowId of [null, "", "w".repeat(201)]) {
			const reply = await dispatch(s, { workflowId });
			expect(reply.status).toBe(400);
		}
		expect((await s.repos.runs.listAll({ limit: 100, offset: 0 })).length).toBe(1);
	});
});

describe("POST /runs/:id/steer", () => {
	test("delivers a coordinator answer and records it", async () => {
		const s = await boot();
		const crd = await startCoordinator(s);
		const run = await worker(s, { coordinatorId: crd, workflowId: "wf-1" });
		const question = await call(s.base, "/questions", {
			method: "POST",
			body: {
				projectId: s.projectId,
				runId: run,
				externalKey: "park-1",
				title: "Which way?",
				body: "Pick",
				options: [{ id: "a", label: "A" }],
				links: [],
			},
		});
		const questionId = (question.body.question as { id: string }).id;
		const reply = await steer(s, run, {
			body: "go with A",
			kind: "answer",
			coordinatorId: crd,
			questionId,
		});
		expect(reply.status).toBe(200);
		expect(reply.body.steer).toMatchObject({
			kind: "answer",
			questionId,
			disposition: "delivered",
			runCoordinatorId: crd,
			runWorkflowId: "wf-1",
			sender: { kind: "coordinator", coordinatorId: crd, verification: "asserted" },
		});
		expect((reply.body.message as { id: string }).id).toBeDefined();
		const listed = await call(s.base, `/runs/${run}/steers`);
		expect(listed.status).toBe(200);
		expect(listed.body.steers).toEqual([reply.body.steer]);
	});

	test("the run's event stream carries the steer events tail prints", async () => {
		const s = await boot();
		const run = await worker(s);
		const sent = await steer(s, run, { body: "nudge", kind: "guidance" });
		const refused = await steer(s, run, { body: "bigger", kind: "scope-change" });
		const res = await fetch(`${s.base}/runs/${run}/events?since=0&limit=100`);
		const kinds = (await res.text())
			.split("\n")
			.filter((line) => line.trim() !== "")
			.map((line) => JSON.parse(line) as { kind: string; payload: { steerId?: string } })
			.filter((e) => e.kind.startsWith("steer."));
		expect(kinds.map((e) => [e.kind, e.payload.steerId])).toEqual([
			["steer.sent", (sent.body.steer as { id: string }).id],
			["steer.refused", (refused.body.steer as { id: string }).id],
		]);
	});

	test("refuses a scope change with 200, the refused record and the grant request", async () => {
		const s = await boot();
		const run = await worker(s);
		const reply = await steer(s, run, { body: "rewrite everything", kind: "scope-change" });
		expect(reply.status).toBe(200);
		expect(reply.body.message).toBeUndefined();
		const grant = reply.body.grantRequest as { id: string; externalKey: string };
		expect(reply.body.steer).toMatchObject({ disposition: "refused", grantQuestionId: grant.id });
		const question = await call(s.base, `/questions/${grant.id}`);
		expect((question.body.question as { state: string }).state).toBe("open");
	});

	test("maps refusals to 400, 404, 409 and 422", async () => {
		const s = await boot();
		const crd = await startCoordinator(s);
		const run = await worker(s);
		const cases: [Record<string, unknown>, number, string][] = [
			[{ body: "x", kind: "nope" }, 400, "validation_error"],
			[{ body: "x", kind: "guidance", coordinatorId: "crd_000000000000" }, 404, "not_found"],
			[{ body: "x", kind: "guidance", coordinatorId: crd }, 409, "steer_not_coordinator_worker"],
			[
				{ body: "token ghp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", kind: "scope-change" },
				422,
				"question_input_rejected",
			],
		];
		for (const [body, status, code] of cases) {
			const reply = await steer(s, run, body);
			expect([reply.status, (reply.body.error as { code: string }).code]).toEqual([status, code]);
		}
		expect((await call(s.base, `/runs/${run}/steers`)).body.steers).toEqual([]);
	});
});

describe("GET /runs/:id/steers", () => {
	test("is operator-only and 404s an unknown run", async () => {
		const s = await boot("public");
		const run = await worker(s, {}, OPERATOR_HEADERS);
		expect((await call(s.base, `/runs/${run}/steers`)).status).toBe(403);
		const operator = await call(s.base, `/runs/${run}/steers`, { headers: OPERATOR_HEADERS });
		expect(operator.body).toEqual({ steers: [] });
		const unknown = await call(s.base, "/runs/run_000000000000/steers", {
			headers: OPERATOR_HEADERS,
		});
		expect(unknown.status).toBe(404);
	});
});
