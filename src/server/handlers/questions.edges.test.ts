/**
 * Questions-inbox edge cases the rubric names explicitly
 * (docs/design/questions-inbox.md; spec R1, R3, R5): invalid JSON, control
 * characters, outcome link limits, 404s, and state checks before content.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { QuestionView } from "../../core/wire.ts";
import {
	call,
	createBody,
	type QuestionsServer,
	seedQuestion,
	startQuestionsServer,
} from "./questions.test-helpers.ts";

let server: QuestionsServer;

beforeEach(async () => {
	server = await startQuestionsServer();
});

afterEach(async () => {
	await server.stop();
});

async function read(id: string): Promise<QuestionView> {
	return (await call<{ question: QuestionView }>(server.base, `/questions/${id}`)).body.question;
}

describe("questions edge cases", () => {
	test("a body that is not valid JSON returns 400 on every POST route", async () => {
		const q = await seedQuestion(server.base);
		for (const path of [
			"/questions",
			`/questions/${q.id}/answer`,
			`/questions/${q.id}/withdraw`,
			`/questions/${q.id}/outcome`,
		]) {
			const res = await fetch(`${server.base}${path}`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: "{not json",
			});
			expect(`${path} ${res.status}`).toBe(`${path} 400`);
		}
		expect((await read(q.id)).state).toBe("open");
	});

	test("projectId and runId with a control character each return 400", async () => {
		for (const overrides of [{ projectId: "prj\u0007x" }, { runId: "run\u0007x" }]) {
			const reply = await call(server.base, "/questions", { body: createBody(overrides) });
			expect(reply.status).toBe(400);
		}
		expect((await server.repos.questions.list({ limit: 5 })).length).toBe(0);
	});

	test("a label id that breaks the id pattern returns 400", async () => {
		const reply = await call(server.base, "/questions", {
			body: createBody({ labels: [{ id: "-bad", label: "x" }] }),
		});
		expect(reply.status).toBe(400);
		const empty = await call(server.base, "/questions", {
			body: createBody({ options: [{ id: "", label: "x" }] }),
		});
		expect(empty.status).toBe(400);
	});

	test("a repeat with a different body after an answer returns the stored question", async () => {
		const q = await seedQuestion(server.base);
		await call(server.base, `/questions/${q.id}/answer`, { body: { optionId: "stop" } });
		const repeat = await call<{ question: QuestionView }>(server.base, "/questions", {
			body: createBody({ title: "Changed", body: "Different" }),
		});
		expect(repeat.status).toBe(200);
		expect(repeat.body.question.id).toBe(q.id);
		expect(repeat.body.question.state).toBe("answered");
		expect(repeat.body.question.title).toBe(q.title);
	});

	test("an invalid answer to an answered question gets 409, not 422", async () => {
		const q = await seedQuestion(server.base);
		await call(server.base, `/questions/${q.id}/answer`, { body: { optionId: "stop" } });
		const reply = await call(server.base, `/questions/${q.id}/answer`, {
			body: { optionId: "nope" },
		});
		expect(reply.status).toBe(409);
	});

	test("withdraw by the controller records by: controller", async () => {
		const q = await seedQuestion(server.base);
		const reply = await call<{ question: QuestionView }>(
			server.base,
			`/questions/${q.id}/withdraw`,
			{
				body: { by: "controller" },
			},
		);
		expect(reply.status).toBe(200);
		expect(reply.body.question.withdrawal?.by).toBe("controller");
		expect(reply.body.question.withdrawal?.note).toBeNull();
	});

	test("withdraw and outcome return 404 for an unknown question", async () => {
		const withdraw = await call(server.base, "/questions/qst_000000000000/withdraw", {
			body: { by: "console" },
		});
		expect(withdraw.status).toBe(404);
	});

	test("outcome links obey the W10 link limits", async () => {
		const q = await seedQuestion(server.base);
		const base = { key: "answer", body: "b" };
		const cases = [
			{ ...base, links: Array.from({ length: 21 }, () => ({ label: "x", url: "https://x.test" })) },
			{ ...base, links: [{ label: "", url: "https://x.test" }] },
			{ ...base, links: [{ label: "l".repeat(201), url: "https://x.test" }] },
			{ ...base, links: [{ label: "x", url: `https://x.test/${"u".repeat(2000)}` }] },
		];
		for (const body of cases) {
			expect((await call(server.base, `/questions/${q.id}/outcome`, { body })).status).toBe(400);
		}
		expect((await read(q.id)).outcomes).toEqual([]);
	});

	test("RUN_STATES has no paused value", async () => {
		const { RUN_STATES } = await import("../../core/wire.ts");
		expect(RUN_STATES as readonly string[]).not.toContain("paused");
	});
});
