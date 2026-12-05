/**
 * QuestionsRepo against a real database (sqlite always, postgres when the
 * env-gated substrate is on): the unique-index idempotency and the guarded
 * open-only transition that carry the inbox's race safety.
 */

import { describe, expect, test } from "bun:test";
import { isPostgresTestEnabled, withDb } from "../testing.ts";
import { DrizzleAdapter } from "./drizzle-adapter.ts";
import { QuestionsRepo } from "./questions.ts";

const AT = "2026-12-04T10:00:00.000Z";

function row(id: string, externalKey: string, createdAt = AT) {
	return {
		id,
		externalKey,
		projectId: "prj_any",
		runId: null,
		title: "Pick one",
		body: "Body",
		options: [{ id: "a", label: "A" }],
		recommendedOptionId: "a",
		labels: [{ id: "false-block", label: "False block" }],
		links: [{ label: "Issue", url: "https://example.com/1" }],
		state: "open" as const,
		answer: null,
		withdrawal: null,
		createdAt,
		updatedAt: createdAt,
	};
}

function suite(dialect: "sqlite" | "postgres"): void {
	describe(`QuestionsRepo (${dialect})`, () => {
		const open = async () => {
			const handle = await withDb({ dialect });
			return { handle, repo: new QuestionsRepo(DrizzleAdapter.for(handle.db)) };
		};

		test("insertIfAbsent stores once per external key and round-trips JSON", async () => {
			const { handle, repo } = await open();
			try {
				const first = await repo.insertIfAbsent(row("qst_1", "k1"));
				expect(first?.options).toEqual([{ id: "a", label: "A" }]);
				expect(await repo.insertIfAbsent(row("qst_2", "k1"))).toBeNull();
				expect((await repo.getByExternalKey("k1"))?.id).toBe("qst_1");
				expect(await repo.get("qst_2")).toBeUndefined();
			} finally {
				await handle.close();
			}
		});

		test("list filters by state and project, oldest first", async () => {
			const { handle, repo } = await open();
			try {
				await repo.insertIfAbsent(row("qst_b", "kb", "2026-12-04T11:00:00.000Z"));
				await repo.insertIfAbsent(row("qst_a", "ka", "2026-12-04T09:00:00.000Z"));
				await repo.insertIfAbsent({ ...row("qst_c", "kc"), projectId: "prj_other" });
				const all = await repo.list({ limit: 10 });
				expect(all.map((r) => r.id)).toEqual(["qst_a", "qst_c", "qst_b"]);
				const other = await repo.list({ projectId: "prj_other", limit: 10 });
				expect(other.map((r) => r.id)).toEqual(["qst_c"]);
				await repo.transitionFromOpen("qst_a", {
					state: "withdrawn",
					at: AT,
					withdrawal: { by: "controller", note: null, at: AT },
				});
				const open = await repo.list({ state: "open", limit: 10 });
				expect(open.map((r) => r.id)).toEqual(["qst_c", "qst_b"]);
				expect((await repo.list({ limit: 1 })).length).toBe(1);
			} finally {
				await handle.close();
			}
		});

		test("transitionFromOpen lands once; a second transition matches nothing", async () => {
			const { handle, repo } = await open();
			try {
				await repo.insertIfAbsent(row("qst_1", "k1"));
				const answer = { optionId: "a", note: null, labels: [], revision: 1, answeredAt: AT };
				const updated = await repo.transitionFromOpen("qst_1", {
					state: "answered",
					at: AT,
					answer,
				});
				expect(updated?.state).toBe("answered");
				expect(updated?.answer).toEqual(answer);
				const again = await repo.transitionFromOpen("qst_1", {
					state: "withdrawn",
					at: AT,
					withdrawal: { by: "console", note: null, at: AT },
				});
				expect(again).toBeNull();
				expect((await repo.get("qst_1"))?.withdrawal).toBeNull();
				expect(
					await repo.transitionFromOpen("qst_missing", { state: "answered", at: AT, answer }),
				).toBeNull();
			} finally {
				await handle.close();
			}
		});

		test("outcomes are unique per (question, key) and listed in append order", async () => {
			const { handle, repo } = await open();
			try {
				await repo.insertIfAbsent(row("qst_1", "k1"));
				await repo.insertIfAbsent(row("qst_2", "k2"));
				const base = { questionId: "qst_1", body: "b", links: [], createdAt: AT };
				expect(await repo.insertOutcomeIfAbsent({ ...base, key: "answer" })).not.toBeNull();
				expect(await repo.insertOutcomeIfAbsent({ ...base, key: "answer" })).toBeNull();
				await repo.insertOutcomeIfAbsent({ ...base, key: "amendment" });
				await repo.insertOutcomeIfAbsent({ ...base, questionId: "qst_2", key: "answer" });
				const listed = await repo.listOutcomes(["qst_1"]);
				expect(listed.map((o) => o.key)).toEqual(["answer", "amendment"]);
				expect((await repo.listOutcomes(["qst_1", "qst_2"])).length).toBe(3);
				expect(await repo.listOutcomes([])).toEqual([]);
			} finally {
				await handle.close();
			}
		});
	});
}

suite("sqlite");
if (isPostgresTestEnabled()) suite("postgres");
