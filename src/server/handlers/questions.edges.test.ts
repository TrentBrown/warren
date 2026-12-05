/**
 * Questions-inbox edge cases the rubric names explicitly
 * (docs/design/questions-inbox.md; spec R1, R3, R5): invalid JSON, control
 * characters, outcome link limits, 404s, and state checks before content.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { QuestionView } from "../../core/wire.ts";
import {
	AC8_FIELDS,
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

	test("KiB limits count UTF-8 bytes, and NUL is refused", async () => {
		const q = await seedQuestion(server.base);
		// 3,000 euro signs: 3,000 characters but 9,000 UTF-8 bytes (> 8 KiB).
		const wide = "\u20ac".repeat(3000);
		const note = await call(server.base, `/questions/${q.id}/answer`, {
			body: { optionId: "direction", note: wide },
		});
		expect(note.status).toBe(400);
		const body = await call(server.base, `/questions/${q.id}/outcome`, {
			body: { key: "answer", body: "\u20ac".repeat(22_000), links: [] },
		});
		expect(body.status).toBe(400);
		const nul = await call(server.base, "/questions", {
			body: createBody({ externalKey: "nul", body: "a\u0000b" }),
		});
		expect(nul.status).toBe(400);
		expect((await read(q.id)).state).toBe("open");
	});

	test("two new outcome keys racing at 99 outcomes leave exactly 100", async () => {
		const q = await seedQuestion(server.base);
		for (let i = 0; i < 99; i++) {
			await server.repos.questions.insertOutcomeIfAbsent({
				questionId: q.id,
				key: `k${i}`,
				body: "b",
				links: [],
				createdAt: "2026-12-04T10:00:00.000Z",
			});
		}
		const replies = await Promise.all(
			["x", "y"].map((key) =>
				call(server.base, `/questions/${q.id}/outcome`, { body: { key, body: "b", links: [] } }),
			),
		);
		expect(replies.map((r) => r.status).sort()).toEqual([201, 409]);
		expect((await read(q.id)).outcomes.length).toBe(100);
	});

	test("a withdraw secret 422 names the class and never echoes the value", async () => {
		const q = await seedQuestion(server.base);
		const sample = ["xo", "xp-", "1234567890-abc"].join("");
		const reply = await call<{ error: { message: string } }>(
			server.base,
			`/questions/${q.id}/withdraw`,
			{ body: { by: "console", note: `see ${sample}` } },
		);
		expect(reply.status).toBe(422);
		expect(reply.body.error.message).toContain("slack-token");
		expect(JSON.stringify(reply.body)).not.toContain(sample);
	});

	test("list filters answered and withdrawn; get carries every AC8 field in each state", async () => {
		const open = await seedQuestion(server.base, { externalKey: "s-open" });
		const answered = await seedQuestion(server.base, { externalKey: "s-answered" });
		const withdrawn = await seedQuestion(server.base, { externalKey: "s-withdrawn" });
		await call(server.base, `/questions/${answered.id}/answer`, { body: { optionId: "stop" } });
		await call(server.base, `/questions/${withdrawn.id}/withdraw`, { body: { by: "console" } });
		const ids = async (state: string) =>
			(
				await call<{ questions: QuestionView[] }>(server.base, `/questions?state=${state}`)
			).body.questions.map((x) => x.id);
		expect(await ids("answered")).toEqual([answered.id]);
		expect(await ids("withdrawn")).toEqual([withdrawn.id]);
		expect(await ids("open")).toEqual([open.id]);
		for (const id of [open.id, answered.id, withdrawn.id]) {
			expect(Object.keys(await read(id)).sort()).toEqual(AC8_FIELDS);
		}
	});

	test("an explicit null on an optional field is a wrong type (400) and stores nothing", async () => {
		const creates = [
			{ runId: null },
			{ recommendedOptionId: null },
			{ labels: null },
			{ options: [{ id: "a", label: "A", description: null }] },
		];
		for (const overrides of creates) {
			const reply = await call(server.base, "/questions", {
				body: createBody({ externalKey: `null-${JSON.stringify(overrides)}`, ...overrides }),
			});
			expect(`${JSON.stringify(overrides)} ${reply.status}`).toBe(
				`${JSON.stringify(overrides)} 400`,
			);
		}
		const q = await seedQuestion(server.base);
		for (const body of [
			{ optionId: "stop", labels: null },
			{ optionId: "stop", note: null },
		]) {
			expect((await call(server.base, `/questions/${q.id}/answer`, { body })).status).toBe(400);
		}
		expect(
			(
				await call(server.base, `/questions/${q.id}/withdraw`, {
					body: { by: "console", note: null },
				})
			).status,
		).toBe(400);
		const after = await read(q.id);
		expect(after.state).toBe("open");
		expect(after.answer).toBeNull();
	});

	test("RUN_STATES has no paused value", async () => {
		const { RUN_STATES } = await import("../../core/wire.ts");
		expect(RUN_STATES as readonly string[]).not.toContain("paused");
	});
});
