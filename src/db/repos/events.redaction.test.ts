import { describe, expect, test } from "bun:test";
import type { SqliteDrizzleDb } from "../client.ts";
import { isPostgresTestEnabled, withDb } from "../testing.ts";
import { AgentsRepo } from "./agents.ts";
import { DrizzleAdapter } from "./drizzle-adapter.ts";
import { EventsRepo } from "./events.ts";
import { ProjectsRepo } from "./projects.ts";
import { RunsRepo } from "./runs.ts";

/** warren#8: `EventsRepo.append` scrubs credentials before a row is stored. */

// Fabricated values. None is a real credential.
const SHAPED_TOKEN = `ghs_${"A".repeat(36)}`;

function suite(dialect: "sqlite" | "postgres"): void {
	describe(`EventsRepo credential redaction (${dialect})`, () => {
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
			const run = await new RunsRepo(adapter).create({
				agentName: "refactor-bot",
				projectId: project.id,
				renderedAgentJson: {},
				prompt: "x",
				trigger: "manual",
			});
			return { handle, events, runId: run.id };
		};

		test("payloadKeyHistory finds a row whose stored value was scrubbed (warren#8)", async () => {
			const { handle, events, runId } = await open();
			try {
				const fingerprint = `sentry:auth failed for ${SHAPED_TOKEN}`;
				await events.append({
					runId,
					sandboxEventSeq: 1,
					ts: new Date(2026, 4, 8, 12, 0, 1).toISOString(),
					kind: "heal.dispatched",
					stream: "system",
					payload: { fingerprint },
				});
				const history = await events.payloadKeyHistory(
					"heal.dispatched",
					"fingerprint",
					fingerprint,
				);
				expect(history.count).toBe(1);
			} finally {
				await handle.close();
			}
		});

		test("payloadKeyHistory still counts a row stored raw before warren#8", async () => {
			const { handle, events, runId } = await open();
			try {
				const fingerprint = `sentry:auth failed for ${SHAPED_TOKEN}`;
				const adapter = DrizzleAdapter.for(handle.db);
				await (adapter.drizzle as SqliteDrizzleDb).insert(adapter.schema.events).values({
					runId,
					sandboxEventSeq: 1,
					ts: new Date(2026, 4, 8, 12, 0, 1).toISOString(),
					kind: "heal.dispatched",
					stream: "system",
					payloadJson: { fingerprint },
				});
				await events.append({
					runId,
					sandboxEventSeq: 2,
					ts: new Date(2026, 4, 8, 12, 0, 2).toISOString(),
					kind: "heal.dispatched",
					stream: "system",
					payload: { fingerprint },
				});
				const history = await events.payloadKeyHistory(
					"heal.dispatched",
					"fingerprint",
					fingerprint,
				);
				expect(history.count).toBe(2);
			} finally {
				await handle.close();
			}
		});

		test("append keeps a delivery.authorized record intact (warren#8)", async () => {
			const { handle, events, runId } = await open();
			try {
				const authorization = {
					commit: "0123456789abcdef0123456789abcdef01234567",
					branch: "warren/run-1",
					openPr: true,
					expectedRemoteSha: null,
					authorizedAt: "2026-12-05T00:00:00.000Z",
				};
				await events.append({
					runId,
					sandboxEventSeq: 1,
					ts: new Date(2026, 4, 8, 12, 0, 1).toISOString(),
					kind: "delivery.authorized",
					stream: "system",
					payload: { authorization, replaces: null },
				});
				const [stored] = await events.listByRun(runId);
				expect(stored?.payloadJson).toEqual({ authorization, replaces: null });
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
