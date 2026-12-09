/**
 * CoordinatorsRepo against a real database (sqlite always, postgres when the
 * env-gated substrate is on), plus a SQLite file store closed and reopened
 * to show a coordinator and its worker tags survive a server restart
 * (docs/design/coordinators.md).
 */

import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { listCoordinatorWorkers } from "../../coordinators/service.ts";
import { openDatabase, type SqliteDrizzleDb } from "../client.ts";
import { isPostgresTestEnabled, withDb } from "../testing.ts";
import { CoordinatorsRepo } from "./coordinators.ts";
import { DrizzleAdapter } from "./drizzle-adapter.ts";
import { EventsRepo } from "./events.ts";
import { createRepos } from "./index.ts";
import { ProjectsRepo } from "./projects.ts";
import { QuestionsRepo } from "./questions.ts";
import { RunsRepo } from "./runs.ts";
import { SteersRepo } from "./steers.ts";

const PROJECT = "prj_coord0000001";

function coordinator(id: string, createdAt: string, label: string | null = null) {
	return { id, label, createdAt, createdBy: "operator" };
}

function runInput(coordinatorId: string | null, at: number) {
	return {
		agentName: "claude-code",
		projectId: PROJECT,
		prompt: "p",
		renderedAgentJson: {},
		trigger: "cli",
		coordinatorId,
		now: new Date(at),
	};
}

function suite(dialect: "sqlite" | "postgres"): void {
	describe(`CoordinatorsRepo (${dialect})`, () => {
		const open = async () => {
			const handle = await withDb({ dialect });
			const adapter = DrizzleAdapter.for(handle.db);
			await new ProjectsRepo(adapter).create({
				id: PROJECT,
				gitUrl: "https://github.com/acme/coord.git",
				localPath: "/tmp/coord",
				defaultBranch: "main",
			});
			return { handle, repo: new CoordinatorsRepo(adapter), runs: new RunsRepo(adapter) };
		};

		test("insert, get and list newest first with a limit", async () => {
			const { handle, repo } = await open();
			try {
				const stored = await repo.insert(coordinator("crd_a", "2026-12-07T09:00:00.000Z", "lab"));
				expect(stored).toEqual(coordinator("crd_a", "2026-12-07T09:00:00.000Z", "lab"));
				await repo.insert(coordinator("crd_c", "2026-12-07T11:00:00.000Z"));
				await repo.insert(coordinator("crd_b", "2026-12-07T10:00:00.000Z"));
				expect(await repo.get("crd_a")).toEqual(stored);
				expect(await repo.get("crd_missing")).toBeUndefined();
				expect((await repo.list(10)).map((c) => c.id)).toEqual(["crd_c", "crd_b", "crd_a"]);
				expect((await repo.list(2)).map((c) => c.id)).toEqual(["crd_c", "crd_b"]);
			} finally {
				await handle.close();
			}
		});

		test("workers are the tagged runs only, oldest first, with summary columns", async () => {
			const { handle, repo, runs } = await open();
			try {
				await repo.insert(coordinator("crd_a", "2026-12-07T09:00:00.000Z"));
				const later = await runs.create(runInput("crd_a", 2_000));
				const earlier = await runs.create(runInput("crd_a", 1_000));
				await runs.create(runInput("crd_b", 1_500));
				await runs.create(runInput(null, 1_200));
				expect(await repo.countWorkers("crd_a")).toBe(2);
				expect(await repo.countWorkers("crd_none")).toBe(0);
				const workers = await repo.listWorkers("crd_a");
				expect(workers.map((w) => w.id)).toEqual([earlier.id, later.id]);
				expect(Object.keys(workers[0] ?? {}).sort()).toEqual(
					[
						"agentName",
						"branch",
						"costUsd",
						"createdAt",
						"endedAt",
						"failureReason",
						"id",
						"prState",
						"prUrl",
						"projectId",
						"startedAt",
						"state",
					].sort(),
				);
				expect(await repo.listWorkers("crd_none")).toEqual([]);
				expect((await runs.get(later.id))?.coordinatorId).toBe("crd_a");
			} finally {
				await handle.close();
			}
		});

		test("the worker list and change cursor behave the same on this dialect", async () => {
			const { handle, repo, runs } = await open();
			try {
				const adapter = DrizzleAdapter.for(handle.db);
				const deps = {
					coordinators: repo,
					events: new EventsRepo(adapter),
					questions: new QuestionsRepo(adapter),
					steers: new SteersRepo(adapter),
				};
				const set = async (id: string, patch: Record<string, unknown>) => {
					const t = adapter.schema.runs;
					const db = adapter.drizzle as SqliteDrizzleDb;
					await adapter.runWrite(db.update(t).set(patch).where(eq(t.id, id)));
				};
				await repo.insert(coordinator("crd_a", "2026-12-07T09:00:00.000Z"));
				const one = await runs.create(runInput("crd_a", 1_000));
				const two = await runs.create(runInput("crd_a", 2_000));
				const first = await listCoordinatorWorkers(deps, "crd_a", null);
				expect(first.runs.map((w) => w.id)).toEqual([one.id, two.id]);
				expect((await listCoordinatorWorkers(deps, "crd_a", first.cursor)).runs).toEqual([]);
				await set(two.id, { costUsd: 0.5, tokensInput: 10 });
				expect((await listCoordinatorWorkers(deps, "crd_a", first.cursor)).runs).toEqual([]);
				await set(one.id, { prUrl: "https://github.com/acme/coord/pull/7", prState: "open" });
				const three = await runs.create(runInput("crd_a", 3_000));
				const next = await listCoordinatorWorkers(deps, "crd_a", first.cursor);
				expect(next.runs.map((w) => w.id)).toEqual([one.id, three.id]);
				expect(next.total).toBe(3);
				expect((await listCoordinatorWorkers(deps, "crd_a", next.cursor)).runs).toEqual([]);
			} finally {
				await handle.close();
			}
		});
	});
}

suite("sqlite");
if (isPostgresTestEnabled()) suite("postgres");

describe("CoordinatorsRepo (sqlite file store)", () => {
	test("a coordinator and its worker tags survive closing and reopening the store", async () => {
		const dir = mkdtempSync(join(tmpdir(), "warren-coordinators-"));
		const path = join(dir, "warren.db");
		try {
			const first = await openDatabase({ path });
			const repos = createRepos(first);
			await repos.projects.create({
				id: PROJECT,
				gitUrl: "https://github.com/acme/coord.git",
				localPath: join(dir, "clone"),
				defaultBranch: "main",
			});
			await repos.coordinators.insert(coordinator("crd_durable", "2026-12-07T09:00:00.000Z"));
			const run = await repos.runs.create(runInput("crd_durable", 1_000));
			await first.close();

			const second = await openDatabase({ path });
			try {
				const reopened = createRepos(second);
				expect((await reopened.coordinators.get("crd_durable"))?.createdBy).toBe("operator");
				expect((await reopened.runs.get(run.id))?.coordinatorId).toBe("crd_durable");
				expect((await reopened.coordinators.listWorkers("crd_durable")).map((w) => w.id)).toEqual([
					run.id,
				]);
			} finally {
				await second.close();
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
