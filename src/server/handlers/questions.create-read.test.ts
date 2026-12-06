/**
 * POST /questions, GET /questions and GET /questions/:id
 * (docs/design/questions-inbox.md; spec AC1-AC3, AC8; rubric R1, R2).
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

describe("POST /questions", () => {
	test("creates an open question with every AC8 field (201)", async () => {
		const reply = await call<{ question: QuestionView }>(server.base, "/questions", {
			body: createBody(),
		});
		expect(reply.status).toBe(201);
		const q = reply.body.question;
		expect(Object.keys(q).sort()).toEqual(AC8_FIELDS);
		expect(q.id).toMatch(/^qst_[0-9a-z]{12}$/);
		expect(q.state).toBe("open");
		expect(q.answer).toBeNull();
		expect(q.withdrawal).toBeNull();
		expect(q.outcomes).toEqual([]);
		expect(q.recommendedOptionId).toBe("extend-allowance");
		expect(q.options[1]).toEqual({
			id: "direction",
			label: "Give direction",
			description: "Guidance",
			noteRequired: true,
		});
		expect(q.runId).toBe("run_fixture000001");
		const posted = createBody();
		for (const key of ["projectId", "externalKey", "title", "body", "labels", "links"] as const) {
			expect(q[key]).toEqual(posted[key] as never);
		}
		expect(q.createdAt).toBe(q.updatedAt);
	});

	test("a repeat externalKey returns the stored question (200) and adds no row", async () => {
		const first = await seedQuestion(server.base);
		const repeat = await call<{ question: QuestionView }>(server.base, "/questions", {
			body: createBody({ title: "A different title" }),
		});
		expect(repeat.status).toBe(200);
		expect(repeat.body.question.id).toBe(first.id);
		expect(repeat.body.question.title).toBe(first.title);
		expect((await server.repos.questions.list({ limit: 10 })).length).toBe(1);
	});

	test("concurrent first posts of one externalKey leave exactly one row", async () => {
		const replies = await Promise.all(
			Array.from({ length: 6 }, () =>
				call<{ question: QuestionView }>(server.base, "/questions", { body: createBody() }),
			),
		);
		const ids = new Set(replies.map((r) => r.body.question.id));
		expect(ids.size).toBe(1);
		expect(replies.filter((r) => r.status === 201).length).toBe(1);
		expect(replies.every((r) => r.status === 201 || r.status === 200)).toBe(true);
		expect((await server.repos.questions.list({ limit: 10 })).length).toBe(1);
	});

	test("runId and labels are optional", async () => {
		const body = createBody();
		delete body.runId;
		delete body.labels;
		delete body.recommendedOptionId;
		const reply = await call<{ question: QuestionView }>(server.base, "/questions", { body });
		expect(reply.status).toBe(201);
		expect(reply.body.question.runId).toBeNull();
		expect(reply.body.question.labels).toEqual([]);
		expect(reply.body.question.recommendedOptionId).toBeNull();
	});

	const malformed: [string, Record<string, unknown>][] = [
		["an unknown key", { extra: 1 }],
		["a missing projectId", { projectId: undefined }],
		["an empty title", { title: "" }],
		["a title over 200 characters", { title: "t".repeat(201) }],
		["a body over 64 KiB", { body: "b".repeat(64 * 1024 + 1) }],
		["no options", { options: [] }],
		[
			"duplicate option ids",
			{
				options: [
					{ id: "a", label: "A" },
					{ id: "a", label: "B" },
				],
			},
		],
		["an option id with spaces", { options: [{ id: "a b", label: "A" }] }],
		["an unknown option key", { options: [{ id: "a", label: "A", weight: 2 }] }],
		["a non-boolean noteRequired", { options: [{ id: "a", label: "A", noteRequired: "yes" }] }],
		["an undeclared recommendedOptionId", { recommendedOptionId: "nope" }],
		[
			"duplicate label ids",
			{
				labels: [
					{ id: "x", label: "X" },
					{ id: "x", label: "Y" },
				],
			},
		],
		["missing links", { links: undefined }],
		["a javascript: link", { links: [{ label: "x", url: "javascript:alert(1)" }] }],
		["a relative link", { links: [{ label: "x", url: "/runs" }] }],
		["a control character in externalKey", { externalKey: "a\nb" }],
		[
			"more than 20 options",
			{ options: Array.from({ length: 21 }, (_, i) => ({ id: `o${i}`, label: "x" })) },
		],
		["a wrong-type title", { title: 5 }],
		["an externalKey over 200 characters", { externalKey: "k".repeat(201) }],
		["a projectId over 128 characters", { projectId: "p".repeat(129) }],
		["a runId over 128 characters", { runId: "r".repeat(129) }],
		["an option label over 200 characters", { options: [{ id: "a", label: "l".repeat(201) }] }],
		[
			"an option description over 2000 characters",
			{ options: [{ id: "a", label: "A", description: "d".repeat(2001) }] },
		],
		[
			"more than 20 labels",
			{ labels: Array.from({ length: 21 }, (_, i) => ({ id: `l${i}`, label: "x" })) },
		],
		[
			"more than 20 links",
			{ links: Array.from({ length: 21 }, () => ({ label: "x", url: "https://x.test" })) },
		],
		[
			"a link label over 200 characters",
			{ links: [{ label: "l".repeat(201), url: "https://x.test" }] },
		],
		[
			"a link URL over 2000 characters",
			{ links: [{ label: "x", url: `https://x.test/${"u".repeat(2000)}` }] },
		],
	];
	for (const [name, overrides] of malformed) {
		test(`refuses ${name} with 400 and stores nothing`, async () => {
			const body = createBody(overrides);
			for (const [k, v] of Object.entries(overrides)) if (v === undefined) delete body[k];
			const reply = await call(server.base, "/questions", { body });
			expect(reply.status).toBe(400);
			expect((await server.repos.questions.list({ limit: 10 })).length).toBe(0);
		});
	}

	test("refuses a non-object body with 400", async () => {
		const reply = await call(server.base, "/questions", { body: [1, 2] });
		expect(reply.status).toBe(400);
	});
});

describe("GET /questions", () => {
	test("filters by state and project, oldest first, with every AC8 field", async () => {
		const a = await seedQuestion(server.base, { externalKey: "k-a" });
		const b = await seedQuestion(server.base, { externalKey: "k-b", projectId: "prj_other" });
		const c = await seedQuestion(server.base, { externalKey: "k-c" });
		await call(server.base, `/questions/${b.id}/answer`, { body: { optionId: "stop" } });
		await call(server.base, `/questions/${c.id}/withdraw`, { body: { by: "controller" } });
		await call(server.base, `/questions/${c.id}/outcome`, {
			body: { key: "answered-elsewhere", body: "done", links: [] },
		});

		const all = await call<{ questions: QuestionView[] }>(server.base, "/questions");
		expect(all.status).toBe(200);
		expect(all.body.questions.map((q) => q.id)).toEqual([a.id, b.id, c.id]);
		for (const q of all.body.questions) expect(Object.keys(q).sort()).toEqual(AC8_FIELDS);
		const [, answered, withdrawn] = all.body.questions;
		expect(answered?.answer?.optionId).toBe("stop");
		expect(withdrawn?.withdrawal?.by).toBe("controller");
		expect(withdrawn?.outcomes.map((o) => o.key)).toEqual(["answered-elsewhere"]);

		const open = await call<{ questions: QuestionView[] }>(server.base, "/questions?state=open");
		expect(open.body.questions.map((q) => q.id)).toEqual([a.id]);
		const other = await call<{ questions: QuestionView[] }>(
			server.base,
			"/questions?projectId=prj_other",
		);
		expect(other.body.questions.map((q) => q.id)).toEqual([b.id]);
		const empty = await call<{ questions: QuestionView[] }>(server.base, "/questions?state=");
		expect(empty.body.questions.length).toBe(3);
	});

	test("returns at most 500 rows", async () => {
		for (let i = 0; i < 501; i++) {
			await server.repos.questions.insertIfAbsent({
				id: `qst_cap${String(i).padStart(9, "0")}`,
				externalKey: `cap-${i}`,
				projectId: "prj_cap",
				runId: null,
				title: "t",
				body: "b",
				options: [{ id: "a", label: "A" }],
				recommendedOptionId: null,
				labels: [],
				links: [],
				state: "open",
				answer: null,
				withdrawal: null,
				createdAt: "2026-12-04T10:00:00.000Z",
				updatedAt: "2026-12-04T10:00:00.000Z",
			});
		}
		const reply = await call<{ questions: QuestionView[] }>(server.base, "/questions");
		expect(reply.body.questions.length).toBe(500);
	});

	test("refuses an unknown state with 400", async () => {
		const reply = await call(server.base, "/questions?state=paused");
		expect(reply.status).toBe(400);
	});
});

describe("GET /questions/:id", () => {
	test("returns the question with its answer and outcomes", async () => {
		const q = await seedQuestion(server.base);
		await call(server.base, `/questions/${q.id}/answer`, {
			body: { optionId: "direction", note: "Use the smaller fixture", labels: ["false-block"] },
		});
		await call(server.base, `/questions/${q.id}/outcome`, {
			body: {
				key: "answer",
				body: "Applied",
				links: [{ label: "PR", url: "https://x.test/pr/1" }],
			},
		});
		const reply = await call<{ question: QuestionView }>(server.base, `/questions/${q.id}`);
		expect(reply.status).toBe(200);
		expect(Object.keys(reply.body.question).sort()).toEqual(AC8_FIELDS);
		expect(reply.body.question.answer).toMatchObject({
			optionId: "direction",
			note: "Use the smaller fixture",
			labels: ["false-block"],
			revision: 1,
		});
		expect(reply.body.question.outcomes).toEqual([
			expect.objectContaining({ key: "answer", body: "Applied" }),
		]);
	});

	test("returns 404 for an unknown id", async () => {
		const reply = await call(server.base, "/questions/qst_000000000000");
		expect(reply.status).toBe(404);
	});
});
