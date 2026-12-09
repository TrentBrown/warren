/**
 * SteersRepo against a real database (sqlite always, postgres when the
 * env-gated substrate is on): insert, settle, per-run list order, count, and
 * the coordinator summaries (docs/design/steering-authority.md). Also the
 * dispatch-time `runs.workflow_id` tag round-trips.
 */

import { describe, expect, test } from "bun:test";
import type { RunSteerInsert } from "../schema.ts";
import { isPostgresTestEnabled, withDb } from "../testing.ts";
import { DrizzleAdapter } from "./drizzle-adapter.ts";
import { ProjectsRepo } from "./projects.ts";
import { RunsRepo } from "./runs.ts";
import { SteersRepo } from "./steers.ts";

const PROJECT = "prj_steer0000001";

function record(id: string, runId: string, sentAt: string): RunSteerInsert {
	return {
		id,
		runId,
		sentAt,
		principal: "operator",
		senderKind: "coordinator",
		senderCoordinatorId: "crd_steer0000001",
		senderLabel: "label",
		senderVerification: "asserted",
		kind: "guidance",
		kindSource: "declared",
		body: "b",
		workflowId: "wf",
		runCoordinatorId: "crd_steer0000001",
		runWorkflowId: "wf",
		priority: "normal",
		disposition: "delivered",
	};
}

function suite(dialect: "sqlite" | "postgres"): void {
	describe(`SteersRepo (${dialect})`, () => {
		const open = async () => {
			const handle = await withDb({ dialect });
			const adapter = DrizzleAdapter.for(handle.db);
			await new ProjectsRepo(adapter).create({
				id: PROJECT,
				gitUrl: "https://github.com/acme/steer.git",
				localPath: "/tmp/steer",
				defaultBranch: "main",
			});
			const runs = new RunsRepo(adapter);
			const run = await runs.create({
				agentName: "claude-code",
				projectId: PROJECT,
				prompt: "p",
				renderedAgentJson: {},
				trigger: "cli",
				workflowId: "wf",
			});
			return { handle, repo: new SteersRepo(adapter), runs, runId: run.id };
		};

		test("stores, settles, lists oldest first, counts and summarizes", async () => {
			const { handle, repo, runs, runId } = await open();
			try {
				expect((await runs.require(runId)).workflowId).toBe("wf");
				await repo.insert(record("stc_b", runId, "2026-12-08T10:00:02.000Z"));
				const a = await repo.insert(record("stc_a", runId, "2026-12-08T10:00:01.000Z"));
				expect(a).toMatchObject({ id: "stc_a", disposition: "delivered", messageId: null });
				const settled = await repo.settle("stc_a", { disposition: "delivered", messageId: "m1" });
				expect(settled.messageId).toBe("m1");
				expect((await repo.settle("stc_b", { disposition: "failed" })).disposition).toBe("failed");
				expect((await repo.listByRun(runId)).map((r) => r.id)).toEqual(["stc_a", "stc_b"]);
				expect(await repo.countByRun(runId)).toBe(2);
				expect(await repo.countByRun("run_none")).toBe(0);
				expect(await repo.summariesForRuns([])).toEqual([]);
				expect(await repo.summariesForRuns([runId, "run_none"])).toEqual([
					{
						id: "stc_a",
						runId,
						kind: "guidance",
						disposition: "delivered",
						sentAt: "2026-12-08T10:00:01.000Z",
						senderKind: "coordinator",
						senderCoordinatorId: "crd_steer0000001",
					},
					{
						id: "stc_b",
						runId,
						kind: "guidance",
						disposition: "failed",
						sentAt: "2026-12-08T10:00:02.000Z",
						senderKind: "coordinator",
						senderCoordinatorId: "crd_steer0000001",
					},
				]);
				await expect(repo.settle("stc_missing", { disposition: "failed" })).rejects.toThrow(
					"vanished",
				);
			} finally {
				await handle.close();
			}
		});
	});
}

suite("sqlite");
if (isPostgresTestEnabled()) suite("postgres");
