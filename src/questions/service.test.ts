/**
 * The questions service against both dialects (sqlite always, postgres when
 * the env-gated substrate is on). Postgres `jsonb` reorders object keys, so
 * the outcome replay and answer round trips must hold there too.
 */

import { describe, expect, test } from "bun:test";
import { createRepos } from "../db/repos/index.ts";
import { isPostgresTestEnabled, withDb } from "../db/testing.ts";
import { QuestionOutcomeConflictError } from "./errors.ts";
import {
	answerQuestion,
	appendQuestionOutcome,
	createQuestion,
	getQuestion,
	listQuestions,
	withdrawQuestion,
} from "./service.ts";

const BODY = {
	projectId: "prj_any",
	externalKey: "k1",
	title: "Pick one",
	body: "Body",
	options: [
		{ id: "a", label: "A", description: "first" },
		{ id: "b", label: "B", noteRequired: true },
	],
	recommendedOptionId: "a",
	labels: [{ id: "false-block", label: "False block" }],
	links: [{ label: "Issue", url: "https://example.com/1" }],
};

const OUTCOME = {
	key: "answer",
	body: "Applied",
	links: [
		{ label: "Comment", url: "https://example.com/c/1" },
		{ label: "PR", url: "https://example.com/pr/2" },
	],
};

function suite(dialect: "sqlite" | "postgres"): void {
	describe(`questions service (${dialect})`, () => {
		const open = async () => {
			const handle = await withDb({ dialect });
			return { handle, deps: { questions: createRepos(handle.db).questions } };
		};

		test("round-trips options, labels, links and the answer", async () => {
			const { handle, deps } = await open();
			try {
				const { question, created } = await createQuestion(deps, BODY);
				expect(created).toBe(true);
				const read = await getQuestion(deps, question.id);
				expect(read.options).toEqual(BODY.options);
				expect(read.labels).toEqual(BODY.labels);
				expect(read.links).toEqual(BODY.links);
				const answered = await answerQuestion(deps, question.id, {
					optionId: "b",
					note: "go",
					labels: ["false-block"],
				});
				expect(answered.answer).toMatchObject({
					optionId: "b",
					note: "go",
					labels: ["false-block"],
				});
				expect((await listQuestions(deps, { state: "answered" })).map((q) => q.id)).toEqual([
					question.id,
				]);
			} finally {
				await handle.close();
			}
		});

		test("an identical outcome replay with links is idempotent; changed links conflict", async () => {
			const { handle, deps } = await open();
			try {
				const { question } = await createQuestion(deps, BODY);
				expect((await appendQuestionOutcome(deps, question.id, OUTCOME)).created).toBe(true);
				const replay = await appendQuestionOutcome(deps, question.id, structuredClone(OUTCOME));
				expect(replay.created).toBe(false);
				expect(replay.question.outcomes).toEqual([expect.objectContaining(OUTCOME)]);
				const reordered = { ...OUTCOME, links: [...OUTCOME.links].reverse() };
				await expect(appendQuestionOutcome(deps, question.id, reordered)).rejects.toBeInstanceOf(
					QuestionOutcomeConflictError,
				);
			} finally {
				await handle.close();
			}
		});

		test("two new outcome keys racing at 99 outcomes leave exactly 100", async () => {
			const { handle, deps } = await open();
			try {
				const { question } = await createQuestion(deps, BODY);
				for (let i = 0; i < 99; i++) {
					await deps.questions.insertOutcomeIfAbsent({
						questionId: question.id,
						key: `k${i}`,
						body: "b",
						links: [],
						createdAt: "2026-12-04T10:00:00.000Z",
					});
				}
				const results = await Promise.allSettled(
					["x", "y", "z"].map((key) =>
						appendQuestionOutcome(deps, question.id, { key, body: "b", links: [] }),
					),
				);
				expect(results.filter((r) => r.status === "fulfilled").length).toBe(1);
				expect((await getQuestion(deps, question.id)).outcomes.length).toBe(100);
			} finally {
				await handle.close();
			}
		});

		test("keeps an explicit noteRequired: false", async () => {
			const { handle, deps } = await open();
			try {
				const options = [
					{ id: "a", label: "A", noteRequired: false },
					{ id: "b", label: "B" },
				];
				const { question } = await createQuestion(deps, { ...BODY, externalKey: "nf", options });
				expect(question.options).toEqual(options);
				expect((await getQuestion(deps, question.id)).options).toEqual(options);
			} finally {
				await handle.close();
			}
		});

		test("withdraw records the actor and blocks a later answer", async () => {
			const { handle, deps } = await open();
			try {
				const { question } = await createQuestion(deps, BODY);
				const withdrawn = await withdrawQuestion(deps, question.id, { by: "controller" });
				expect(withdrawn.withdrawal).toMatchObject({ by: "controller", note: null });
				await expect(answerQuestion(deps, question.id, { optionId: "a" })).rejects.toThrow(
					/only an open question changes/,
				);
			} finally {
				await handle.close();
			}
		});
	});
}

suite("sqlite");
if (isPostgresTestEnabled()) suite("postgres");
