/**
 * Per-run event ordering (warren#26): `EventsRepo.append` assigns every row
 * the run's next `seq`, for both authors, on both dialects. Postgres runs
 * when `WARREN_TEST_PG_URL` is set (`bun run test:pg`), where the test pool's
 * two connections give real insert races.
 */

import { describe, expect, test } from "bun:test";
import type { SqliteDrizzleDb } from "../client.ts";
import { isPostgresTestEnabled, withDb } from "../testing.ts";
import { AgentsRepo } from "./agents.ts";
import { DrizzleAdapter } from "./drizzle-adapter.ts";
import { APPEND_SEQ_ATTEMPTS, EventsRepo } from "./events.ts";
import { ProjectsRepo } from "./projects.ts";
import { RunsRepo } from "./runs.ts";

const WRITERS = 8;
const PER_WRITER = 12;
/** The concurrency tests make ~100 Postgres round trips; leave room on a loaded host. */
const CONCURRENCY_TIMEOUT_MS = 20_000;

function suite(dialect: "sqlite" | "postgres"): void {
	describe(`EventsRepo seq allocation (${dialect})`, () => {
		const open = async () => {
			const handle = await withDb({ dialect });
			const adapter = DrizzleAdapter.for(handle.db);
			const events = new EventsRepo(adapter, { envSecretPattern: null });
			await new AgentsRepo(adapter).upsert({ name: "refactor-bot", renderedJson: {} });
			const project = await new ProjectsRepo(adapter).create({
				gitUrl: "https://github.com/x/y.git",
				localPath: "/data/projects/x/y",
				defaultBranch: "main",
			});
			const runs = new RunsRepo(adapter);
			const newRun = async (): Promise<string> =>
				(
					await runs.create({
						agentName: "refactor-bot",
						projectId: project.id,
						renderedAgentJson: {},
						prompt: "x",
						trigger: "manual",
					})
				).id;
			return { handle, adapter, events, runId: await newRun(), newRun };
		};

		/** Writer `w` alternates sandbox (bridge) and Warren-authored appends. */
		async function writer(events: EventsRepo, runId: string, w: number): Promise<void> {
			for (let i = 0; i < PER_WRITER; i += 1) {
				const sandbox = (w + i) % 2 === 0;
				await events.append({
					runId,
					...(sandbox ? { sourceSeq: w * 1000 + i, origin: "warren" as const } : {}),
					ts: new Date().toISOString(),
					kind: sandbox ? "text" : "steer.sent",
					stream: sandbox ? "stdout" : "system",
					payload: { w, i },
				});
			}
		}

		test(
			"concurrent appends from both authors get unique, consecutive seqs",
			async () => {
				const { handle, events, runId, newRun } = await open();
				try {
					const other = await newRun();
					await Promise.all([
						...Array.from({ length: WRITERS }, (_, w) => writer(events, runId, w)),
						writer(events, other, 0),
					]);
					const rows = await events.listByRun(runId);
					expect(rows.map((r) => r.sandboxEventSeq)).toEqual(
						Array.from({ length: WRITERS * PER_WRITER }, (_, i) => i + 1),
					);
					// Each writer's own appends keep their order.
					for (let w = 0; w < WRITERS; w += 1) {
						const mine = rows.filter((r) => (r.payloadJson as { w: number }).w === w);
						expect(mine.map((r) => (r.payloadJson as { i: number }).i)).toEqual(
							Array.from({ length: PER_WRITER }, (_, i) => i),
						);
					}
					// Sandbox rows keep the sandbox seq; Warren rows leave it NULL.
					for (const r of rows) {
						expect(r.sourceSeq === null).toBe(r.kind === "steer.sent");
					}
					// Seqs are per run: the other run starts at 1.
					const otherSeqs = (await events.listByRun(other)).map((r) => r.sandboxEventSeq);
					expect(otherSeqs).toEqual(Array.from({ length: PER_WRITER }, (_, i) => i + 1));
				} finally {
					await handle.close();
				}
			},
			CONCURRENCY_TIMEOUT_MS,
		);

		test("the unique index rejects a second row with the same run and seq", async () => {
			const { handle, adapter, events, runId } = await open();
			try {
				const first = await events.append({
					runId,
					ts: new Date().toISOString(),
					kind: "text",
					payload: {},
				});
				// Same typed-as-sqlite convention as the repos: the adapter dispatches
				// the terminator dialect-correctly.
				const db = adapter.drizzle as SqliteDrizzleDb;
				const duplicate = adapter.runReturningOne(
					db
						.insert(adapter.schema.events)
						.values({
							runId,
							sandboxEventSeq: first.sandboxEventSeq,
							ts: new Date().toISOString(),
							kind: "text",
							payloadJson: {},
						})
						.returning(),
				);
				await expect(duplicate).rejects.toThrow();
				expect(await events.countByRun(runId)).toBe(1);
			} finally {
				await handle.close();
			}
		});

		test(
			"a reader paging by since while writers append sees every row exactly once",
			async () => {
				const { handle, events, runId } = await open();
				try {
					const seen: number[] = [];
					let last = 0;
					const page = async (): Promise<void> => {
						const rows = await events.listByRun(runId, { sinceSeq: last, limit: 7 });
						for (const r of rows) {
							seen.push(r.id);
							last = r.sandboxEventSeq;
						}
					};
					let writing = true;
					const writers = Promise.all(
						Array.from({ length: WRITERS }, (_, w) => writer(events, runId, w)),
					).finally(() => {
						writing = false;
					});
					while (writing) await page();
					await writers;
					// Drain what the last in-flight pages left behind.
					for (let before = -1; before !== seen.length; ) {
						before = seen.length;
						await page();
					}
					const all = await events.listByRun(runId);
					expect(seen).toEqual(all.map((r) => r.id));
				} finally {
					await handle.close();
				}
			},
			CONCURRENCY_TIMEOUT_MS,
		);

		test("append names the run when every allocation attempt loses", async () => {
			const { handle, adapter, events, runId } = await open();
			try {
				const real = adapter.runReturningAll.bind(adapter);
				let calls = 0;
				adapter.runReturningAll = (async () => {
					calls += 1;
					return [];
				}) as typeof adapter.runReturningAll;
				await expect(
					events.append({ runId, ts: new Date().toISOString(), kind: "text", payload: {} }),
				).rejects.toThrow(`no free seq for run ${runId} after ${APPEND_SEQ_ATTEMPTS} attempts`);
				expect(calls).toBe(APPEND_SEQ_ATTEMPTS);
				adapter.runReturningAll = real;
			} finally {
				await handle.close();
			}
		});
	});
}

suite("sqlite");
if (isPostgresTestEnabled()) {
	suite("postgres");
}
