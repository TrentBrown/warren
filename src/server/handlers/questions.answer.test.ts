/**
 * POST /questions/:id/answer and /withdraw (docs/design/questions-inbox.md;
 * spec AC4-AC6; rubric R3-R5): the 409/422 rules, nothing stored on a
 * refusal, and exactly one winner under concurrency.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { QuestionView } from "../../core/wire.ts";
import { secretSample } from "../../questions/secrets.test-helpers.ts";
import {
	AC8_FIELDS,
	call,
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

describe("POST /questions/:id/answer", () => {
	test("records the answer with revision 1 and leaves open", async () => {
		const q = await seedQuestion(server.base);
		const reply = await call<{ question: QuestionView }>(server.base, `/questions/${q.id}/answer`, {
			body: { optionId: "extend-allowance", labels: ["false-block"] },
		});
		expect(reply.status).toBe(200);
		expect(Object.keys(reply.body.question).sort()).toEqual(AC8_FIELDS);
		expect(reply.body.question.state).toBe("answered");
		expect(reply.body.question.answer).toEqual({
			optionId: "extend-allowance",
			note: null,
			labels: ["false-block"],
			revision: 1,
			answeredAt: reply.body.question.updatedAt,
		});
	});

	test("keeps a note verbatim and stores a blank optional note as null", async () => {
		const a = await seedQuestion(server.base, { externalKey: "a" });
		const note = "  Use the smaller fixture.\nThen retry.  ";
		const first = await call<{ question: QuestionView }>(server.base, `/questions/${a.id}/answer`, {
			body: { optionId: "direction", note },
		});
		expect(first.body.question.answer?.note).toBe(note);
		const b = await seedQuestion(server.base, { externalKey: "b" });
		const second = await call<{ question: QuestionView }>(
			server.base,
			`/questions/${b.id}/answer`,
			{
				body: { optionId: "stop", note: "   " },
			},
		);
		expect(second.body.question.answer?.note).toBeNull();
	});

	test("returns 409 for an answered and for a withdrawn question", async () => {
		const answered = await seedQuestion(server.base, { externalKey: "a" });
		await call(server.base, `/questions/${answered.id}/answer`, { body: { optionId: "stop" } });
		const again = await call(server.base, `/questions/${answered.id}/answer`, {
			body: { optionId: "extend-allowance" },
		});
		expect(again.status).toBe(409);
		expect((await read(answered.id)).answer?.optionId).toBe("stop");

		const withdrawn = await seedQuestion(server.base, { externalKey: "w" });
		await call(server.base, `/questions/${withdrawn.id}/withdraw`, { body: { by: "console" } });
		const late = await call(server.base, `/questions/${withdrawn.id}/answer`, {
			body: { optionId: "stop" },
		});
		expect(late.status).toBe(409);
		expect((await read(withdrawn.id)).answer).toBeNull();
	});

	const refusals: [string, Record<string, unknown>, string][] = [
		["an unknown option", { optionId: "nope" }, "nope"],
		["an undeclared label", { optionId: "stop", labels: ["urgent"] }, "urgent"],
		["a missing required note", { optionId: "direction" }, "requires a note"],
		["a blank required note", { optionId: "direction", note: " \n\t " }, "requires a note"],
	];
	for (const [name, body, message] of refusals) {
		test(`returns 422 for ${name} and stores nothing`, async () => {
			const q = await seedQuestion(server.base);
			const reply = await call<{ error: { code: string; message: string } }>(
				server.base,
				`/questions/${q.id}/answer`,
				{ body },
			);
			expect(reply.status).toBe(422);
			expect(reply.body.error.code).toBe("question_input_rejected");
			expect(reply.body.error.message).toContain(message);
			const after = await read(q.id);
			expect(after.state).toBe("open");
			expect(after.answer).toBeNull();
			expect(after.updatedAt).toBe(q.updatedAt);
		});
	}

	for (const name of ["slack-token", "github-token", "bearer-credential", "private-key"]) {
		test(`returns 422 naming ${name} for a secret note, never echoing it`, async () => {
			const q = await seedQuestion(server.base);
			const sample = secretSample(name);
			const reply = await call<{ error: { message: string } }>(
				server.base,
				`/questions/${q.id}/answer`,
				{
					body: { optionId: "direction", note: `try ${sample}` },
				},
			);
			expect(reply.status).toBe(422);
			expect(reply.body.error.message).toContain(name);
			expect(JSON.stringify(reply.body)).not.toContain(sample);
			const after = await read(q.id);
			expect(after.state).toBe("open");
			expect(after.answer).toBeNull();
		});
	}

	test("returns 400 for malformed bodies and 404 for an unknown question", async () => {
		const q = await seedQuestion(server.base);
		const malformed: Record<string, unknown>[] = [
			{},
			{ optionId: 3 },
			{ optionId: "stop", extra: true },
			{ optionId: "stop", note: 7 },
			{ optionId: "stop", labels: "false-block" },
			{ optionId: "stop", labels: [1] },
			{ optionId: "stop", labels: ["false-block", "false-block"] },
			{ optionId: "stop", note: "n".repeat(8 * 1024 + 1) },
		];
		for (const body of malformed) {
			const reply = await call(server.base, `/questions/${q.id}/answer`, { body });
			expect(`${JSON.stringify(body).slice(0, 60)} ${reply.status}`).toBe(
				`${JSON.stringify(body).slice(0, 60)} 400`,
			);
		}
		const after = await read(q.id);
		expect(after.state).toBe("open");
		expect(after.answer).toBeNull();
		const missing = await call(server.base, "/questions/qst_000000000000/answer", {
			body: { optionId: "stop" },
		});
		expect(missing.status).toBe(404);
	});

	test("concurrent answers and an answer racing a withdrawal produce exactly one winner", async () => {
		const q = await seedQuestion(server.base);
		const replies = await Promise.all([
			call<{ question: QuestionView }>(server.base, `/questions/${q.id}/answer`, {
				body: { optionId: "stop" },
			}),
			call<{ question: QuestionView }>(server.base, `/questions/${q.id}/answer`, {
				body: { optionId: "extend-allowance" },
			}),
			call<{ question: QuestionView }>(server.base, `/questions/${q.id}/withdraw`, {
				body: { by: "console" },
			}),
		]);
		expect(replies.map((r) => r.status).sort()).toEqual([200, 409, 409]);
		const winner = replies.find((r) => r.status === 200)?.body.question;
		const after = await read(q.id);
		expect(after.state as string).toBe(winner?.state ?? "missing");
		expect(after.answer).toEqual(winner?.answer ?? null);
		expect(after.withdrawal).toEqual(winner?.withdrawal ?? null);
	});
});

describe("POST /questions/:id/withdraw", () => {
	test("records by, note and at", async () => {
		const q = await seedQuestion(server.base);
		const reply = await call<{ question: QuestionView }>(
			server.base,
			`/questions/${q.id}/withdraw`,
			{
				body: { by: "console", note: "Handling this in T3" },
			},
		);
		expect(reply.status).toBe(200);
		expect(Object.keys(reply.body.question).sort()).toEqual(AC8_FIELDS);
		expect(reply.body.question.state).toBe("withdrawn");
		expect(reply.body.question.withdrawal).toEqual({
			by: "console",
			note: "Handling this in T3",
			at: reply.body.question.updatedAt,
		});
	});

	test("returns 409 when not open, 400 for malformed bodies", async () => {
		const q = await seedQuestion(server.base);
		for (const body of [
			{ by: "human" },
			{},
			{ by: "console", extra: 1 },
			{ by: "console", note: 5 },
			{ by: "console", note: "n".repeat(8 * 1024 + 1) },
		]) {
			const reply = await call(server.base, `/questions/${q.id}/withdraw`, { body });
			expect(reply.status).toBe(400);
		}
		expect((await read(q.id)).state).toBe("open");
		await call(server.base, `/questions/${q.id}/answer`, { body: { optionId: "stop" } });
		const late = await call(server.base, `/questions/${q.id}/withdraw`, {
			body: { by: "controller" },
		});
		expect(late.status).toBe(409);
		expect((await read(q.id)).withdrawal).toBeNull();
	});

	test("returns 422 for a secret note and leaves the question open", async () => {
		const q = await seedQuestion(server.base);
		const reply = await call(server.base, `/questions/${q.id}/withdraw`, {
			body: { by: "console", note: secretSample("aws-access-key") },
		});
		expect(reply.status).toBe(422);
		const after = await read(q.id);
		expect(after.state).toBe("open");
		expect(after.withdrawal).toBeNull();
	});

	test("concurrent withdrawals produce exactly one 200 and one 409", async () => {
		const q = await seedQuestion(server.base);
		const replies = await Promise.all([
			call(server.base, `/questions/${q.id}/withdraw`, { body: { by: "console" } }),
			call(server.base, `/questions/${q.id}/withdraw`, { body: { by: "controller" } }),
		]);
		expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
	});
});
