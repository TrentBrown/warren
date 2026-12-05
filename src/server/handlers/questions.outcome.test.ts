/**
 * POST /questions/:id/outcome (docs/design/questions-inbox.md; spec AC7;
 * rubric R5): append-only in every state, idempotent on (question, key).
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

const OUTCOME = {
	key: "answer",
	body: 'Applied: extended the allowance by 2.\n\n```json\n{"schemaVersion":1}\n```',
	links: [{ label: "Comment", url: "https://github.com/o/r/issues/1#issuecomment-1" }],
};

async function outcomes(id: string): Promise<QuestionView["outcomes"]> {
	return (await call<{ question: QuestionView }>(server.base, `/questions/${id}`)).body.question
		.outcomes;
}

describe("POST /questions/:id/outcome", () => {
	test("appends in every state and returns the question (201)", async () => {
		const open = await seedQuestion(server.base, { externalKey: "o" });
		const answered = await seedQuestion(server.base, { externalKey: "a" });
		const withdrawn = await seedQuestion(server.base, { externalKey: "w" });
		await call(server.base, `/questions/${answered.id}/answer`, { body: { optionId: "stop" } });
		await call(server.base, `/questions/${withdrawn.id}/withdraw`, { body: { by: "console" } });
		for (const q of [open, answered, withdrawn]) {
			const reply = await call<{ question: QuestionView }>(
				server.base,
				`/questions/${q.id}/outcome`,
				{
					body: OUTCOME,
				},
			);
			expect(reply.status).toBe(201);
			expect(Object.keys(reply.body.question).sort()).toEqual(AC8_FIELDS);
			expect(reply.body.question.id).toBe(q.id);
			expect(reply.body.question.outcomes.at(-1)).toEqual({
				...OUTCOME,
				createdAt: expect.any(String) as unknown as string,
			});
		}
		const after = await call<{ question: QuestionView }>(server.base, `/questions/${answered.id}`);
		expect(after.body.question.state).toBe("answered");
	});

	test("an identical repeat returns 200 and adds nothing", async () => {
		const q = await seedQuestion(server.base);
		await call(server.base, `/questions/${q.id}/outcome`, { body: OUTCOME });
		const repeat = await call(server.base, `/questions/${q.id}/outcome`, { body: OUTCOME });
		expect(repeat.status).toBe(200);
		expect((await outcomes(q.id)).length).toBe(1);
	});

	test("the same key with a changed body or changed links returns 409", async () => {
		const q = await seedQuestion(server.base);
		await call(server.base, `/questions/${q.id}/outcome`, { body: OUTCOME });
		const changedBody = await call<{ error: { code: string } }>(
			server.base,
			`/questions/${q.id}/outcome`,
			{ body: { ...OUTCOME, body: "Something else" } },
		);
		expect(changedBody.status).toBe(409);
		expect(changedBody.body.error.code).toBe("question_outcome_conflict");
		const changedLinks = await call(server.base, `/questions/${q.id}/outcome`, {
			body: { ...OUTCOME, links: [] },
		});
		expect(changedLinks.status).toBe(409);
		expect(await outcomes(q.id)).toEqual([expect.objectContaining(OUTCOME)]);
	});

	test("keeps distinct keys in append order", async () => {
		const q = await seedQuestion(server.base);
		for (const key of ["answer", "amendment", "rejection-1"]) {
			await call(server.base, `/questions/${q.id}/outcome`, { body: { ...OUTCOME, key } });
		}
		expect((await outcomes(q.id)).map((o) => o.key)).toEqual([
			"answer",
			"amendment",
			"rejection-1",
		]);
	});

	const secretFields: [string, (s: string) => Record<string, unknown>][] = [
		["key", (s) => ({ ...OUTCOME, key: `k ${s}` })],
		["body", (s) => ({ ...OUTCOME, body: `see ${s}` })],
		["link label", (s) => ({ ...OUTCOME, links: [{ label: s, url: "https://x.test" }] })],
		["link url", (s) => ({ ...OUTCOME, links: [{ label: "x", url: `https://x.test/?t=${s}` }] })],
	];
	for (const [field, build] of secretFields) {
		test(`returns 422 for a secret in the ${field} and stores nothing`, async () => {
			const q = await seedQuestion(server.base);
			const sample = secretSample("github-token");
			const reply = await call(server.base, `/questions/${q.id}/outcome`, { body: build(sample) });
			expect(reply.status).toBe(422);
			expect(JSON.stringify(reply.body)).not.toContain(sample);
			expect(await outcomes(q.id)).toEqual([]);
		});
	}

	const malformed: [string, Record<string, unknown>][] = [
		["an unknown field", { ...OUTCOME, extra: 1 }],
		["missing links", { key: "answer", body: "b" }],
		["a non-http link", { ...OUTCOME, links: [{ label: "x", url: "file:///etc/passwd" }] }],
		["an oversize body", { ...OUTCOME, body: "b".repeat(64 * 1024 + 1) }],
		["an empty key", { ...OUTCOME, key: "" }],
		["an oversize key", { ...OUTCOME, key: "k".repeat(129) }],
		["a non-string body", { ...OUTCOME, body: 5 }],
	];
	for (const [name, body] of malformed) {
		test(`returns 400 for ${name} and stores nothing`, async () => {
			const q = await seedQuestion(server.base);
			const reply = await call(server.base, `/questions/${q.id}/outcome`, { body });
			expect(reply.status).toBe(400);
			expect(await outcomes(q.id)).toEqual([]);
		});
	}

	test("returns 404 for an unknown question", async () => {
		const reply = await call(server.base, "/questions/qst_000000000000/outcome", { body: OUTCOME });
		expect(reply.status).toBe(404);
	});

	test("concurrent posts of one key and body leave exactly one outcome", async () => {
		const q = await seedQuestion(server.base);
		const replies = await Promise.all(
			Array.from({ length: 5 }, () =>
				call(server.base, `/questions/${q.id}/outcome`, { body: OUTCOME }),
			),
		);
		expect(replies.filter((r) => r.status === 201).length).toBe(1);
		expect(replies.every((r) => r.status === 201 || r.status === 200)).toBe(true);
		expect((await outcomes(q.id)).length).toBe(1);
	});

	test("concurrent posts of one key with different bodies or links: one 201, the rest 409", async () => {
		for (const variant of ["body", "links"] as const) {
			const q = await seedQuestion(server.base, { externalKey: `race-${variant}` });
			const bodies = Array.from({ length: 4 }, (_, i) =>
				variant === "body"
					? { ...OUTCOME, body: `body ${i}` }
					: { ...OUTCOME, links: [{ label: `l${i}`, url: `https://x.test/${i}` }] },
			);
			const replies = await Promise.all(
				bodies.map((body) => call(server.base, `/questions/${q.id}/outcome`, { body })),
			);
			expect(replies.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
			const winner = bodies[replies.findIndex((r) => r.status === 201)];
			expect(await outcomes(q.id)).toEqual([expect.objectContaining(winner ?? {})]);
		}
	});

	test("refuses a new key past 100 outcomes with 409", async () => {
		const q = await seedQuestion(server.base);
		for (let i = 0; i < 100; i++) {
			await server.repos.questions.insertOutcomeIfAbsent({
				questionId: q.id,
				key: `k${i}`,
				body: "b",
				links: [],
				createdAt: "2026-12-04T10:00:00.000Z",
			});
		}
		const reply = await call(server.base, `/questions/${q.id}/outcome`, { body: OUTCOME });
		expect(reply.status).toBe(409);
		const repeat = await call(server.base, `/questions/${q.id}/outcome`, {
			body: { key: "k1", body: "b", links: [] },
		});
		expect(repeat.status).toBe(200);
	});
});
