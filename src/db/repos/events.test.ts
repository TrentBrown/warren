import { describe, expect, test } from "bun:test";
import { buildEnvSecretPattern, REDACTED_MARKER } from "../../observability/event-scrub.ts";
import { isPostgresTestEnabled, withDb } from "../testing.ts";
import { AgentsRepo } from "./agents.ts";
import { DrizzleAdapter } from "./drizzle-adapter.ts";
import { EventsRepo } from "./events.ts";
import { ProjectsRepo } from "./projects.ts";
import { RunsRepo } from "./runs.ts";

// Fabricated values. None is a real credential.
const SHAPED_TOKEN = `ghs_${"A".repeat(36)}`;
const ENV_ONLY_SECRET = "opaque-env-credential-0123456789";
const UNKNOWN_SHAPE = "s3cretNoKnownShape42";
const KEY_ONLY_SECRET = "opaqueHeaderValue77";

function suite(dialect: "sqlite" | "postgres"): void {
	describe(`EventsRepo (${dialect})`, () => {
		const open = async (opts: { envSecretPattern?: RegExp | null } = {}) => {
			const handle = await withDb({ dialect });
			const adapter = DrizzleAdapter.for(handle.db);
			const agents = new AgentsRepo(adapter);
			const projects = new ProjectsRepo(adapter);
			const runs = new RunsRepo(adapter);
			const events = new EventsRepo(adapter, { envSecretPattern: opts.envSecretPattern ?? null });
			await agents.upsert({ name: "refactor-bot", renderedJson: {} });
			const project = await projects.create({
				gitUrl: "https://github.com/x/y.git",
				localPath: "/data/projects/x/y",
				defaultBranch: "main",
			});
			const run = await runs.create({
				agentName: "refactor-bot",
				projectId: project.id,
				renderedAgentJson: {},
				prompt: "x",
				trigger: "manual",
			});
			return { handle, events, runId: run.id };
		};

		function append(
			events: EventsRepo,
			runId: string,
			seq: number,
			kind = "text",
			stream: "stdout" | "stderr" | "system" = "stdout",
		) {
			return events.append({
				runId,
				sandboxEventSeq: seq,
				ts: new Date(2026, 4, 8, 12, 0, seq).toISOString(),
				kind,
				stream,
				payload: { seq },
			});
		}

		test("append returns the inserted row with an autoincrement id and parsed payload", async () => {
			const { handle, events, runId } = await open();
			try {
				const row = await append(events, runId, 1);
				expect(row.id).toBeGreaterThan(0);
				expect(row.runId).toBe(runId);
				expect(row.sandboxEventSeq).toBe(1);
				expect(row.payloadJson).toEqual({ seq: 1 });
			} finally {
				await handle.close();
			}
		});

		test("append replaces U+0000 with U+FFFD in nested payload strings (warren-fb5e)", async () => {
			const { handle, events, runId } = await open();
			try {
				const row = await events.append({
					runId,
					sandboxEventSeq: 1,
					ts: new Date(2026, 4, 8, 12, 0, 1).toISOString(),
					kind: "tool_result",
					stream: "stdout",
					payload: {
						result: "before\u0000after",
						nested: { list: ["x\u0000y", { deep: "\u0000" }] },
						untouched: 42,
					},
				});
				expect(row.payloadJson).toEqual({
					result: "before\uFFFDafter",
					nested: { list: ["x\uFFFDy", { deep: "\uFFFD" }] },
					untouched: 42,
				});
			} finally {
				await handle.close();
			}
		});

		test("append stores no credential in any form and returns the scrubbed row (warren#8)", async () => {
			const envSecretPattern = buildEnvSecretPattern({ CLAUDE_CODE_OAUTH_TOKEN: ENV_ONLY_SECRET });
			const { handle, events, runId } = await open({ envSecretPattern });
			try {
				const row = await events.append({
					runId,
					sandboxEventSeq: 1,
					ts: new Date(2026, 4, 8, 12, 0, 1).toISOString(),
					kind: "tool_result",
					stream: "stdout",
					payload: {
						shaped: `push failed with ${SHAPED_TOKEN}`,
						userinfo: `https://x-access-token:${UNKNOWN_SHAPE}@github.com/o/r.git`,
						env: `CLAUDE_CODE_OAUTH_TOKEN=${ENV_ONLY_SECRET}`,
						headers: { authorization: KEY_ONLY_SECRET },
						sandboxRunId: "pod-uid-1",
					},
				});
				const [stored] = await events.listByRun(runId);
				for (const persisted of [row.payloadJson, stored?.payloadJson]) {
					const text = JSON.stringify(persisted);
					for (const secret of [SHAPED_TOKEN, UNKNOWN_SHAPE, ENV_ONLY_SECRET, KEY_ONLY_SECRET]) {
						expect(text).not.toContain(secret);
					}
					expect(persisted).toEqual({
						shaped: `push failed with ${REDACTED_MARKER}`,
						userinfo: `${REDACTED_MARKER}github.com/o/r.git`,
						env: `CLAUDE_CODE_OAUTH_TOKEN=${REDACTED_MARKER}`,
						headers: { authorization: REDACTED_MARKER },
						sandboxRunId: "pod-uid-1",
					});
				}
			} finally {
				await handle.close();
			}
		});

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

		test("append leaves a literal six-character \\u0000 escape-sequence text unchanged", async () => {
			const { handle, events, runId } = await open();
			try {
				const literal = "text with \\u0000 escape";
				const row = await events.append({
					runId,
					sandboxEventSeq: 1,
					ts: new Date(2026, 4, 8, 12, 0, 1).toISOString(),
					kind: "text",
					stream: "stdout",
					payload: { note: literal },
				});
				expect(row.payloadJson).toEqual({ note: literal });
			} finally {
				await handle.close();
			}
		});

		test("listByRun returns events ordered by sandbox_event_seq", async () => {
			const { handle, events, runId } = await open();
			try {
				await append(events, runId, 3);
				await append(events, runId, 1);
				await append(events, runId, 2);
				const got = (await events.listByRun(runId)).map((e) => e.sandboxEventSeq);
				expect(got).toEqual([1, 2, 3]);
			} finally {
				await handle.close();
			}
		});

		test("listByRun({ sinceSeq }) excludes events at or below the cursor", async () => {
			const { handle, events, runId } = await open();
			try {
				await append(events, runId, 1);
				await append(events, runId, 2);
				await append(events, runId, 3);
				const got = (await events.listByRun(runId, { sinceSeq: 1 })).map((e) => e.sandboxEventSeq);
				expect(got).toEqual([2, 3]);
			} finally {
				await handle.close();
			}
		});

		test("listByRun({ limit }) caps the page size", async () => {
			const { handle, events, runId } = await open();
			try {
				for (let i = 1; i <= 10; i++) await append(events, runId, i);
				expect((await events.listByRun(runId, { limit: 3 })).map((e) => e.sandboxEventSeq)).toEqual(
					[1, 2, 3],
				);
			} finally {
				await handle.close();
			}
		});

		test("listTail returns the last N in seq-ascending order", async () => {
			const { handle, events, runId } = await open();
			try {
				for (let i = 1; i <= 5; i++) await append(events, runId, i);
				expect((await events.listTail(runId, 2)).map((e) => e.sandboxEventSeq)).toEqual([4, 5]);
			} finally {
				await handle.close();
			}
		});

		test("listTail with limit <= 0 returns []", async () => {
			const { handle, events, runId } = await open();
			try {
				await append(events, runId, 1);
				expect(await events.listTail(runId, 0)).toEqual([]);
				expect(await events.listTail(runId, -1)).toEqual([]);
			} finally {
				await handle.close();
			}
		});

		test("maxSeqForRun returns null when no events exist, else the max seq", async () => {
			const { handle, events, runId } = await open();
			try {
				expect(await events.maxSeqForRun(runId)).toBeNull();
				await append(events, runId, 1);
				await append(events, runId, 7);
				await append(events, runId, 3);
				expect(await events.maxSeqForRun(runId)).toBe(7);
			} finally {
				await handle.close();
			}
		});

		test("countByRun reports the row count", async () => {
			const { handle, events, runId } = await open();
			try {
				expect(await events.countByRun(runId)).toBe(0);
				await append(events, runId, 1);
				await append(events, runId, 2);
				expect(await events.countByRun(runId)).toBe(2);
			} finally {
				await handle.close();
			}
		});

		test("listToolEventsForRun returns only tool_use/tool_result rows ordered by seq", async () => {
			const { handle, events, runId } = await open();
			try {
				await append(events, runId, 1, "text");
				await append(events, runId, 4, "tool_result");
				await append(events, runId, 2, "tool_use");
				await append(events, runId, 3, "thinking");
				const rows = await events.listToolEventsForRun(runId);
				expect(rows.map((r) => [r.kind, r.sandboxEventSeq])).toEqual([
					["tool_use", 2],
					["tool_result", 4],
				]);
			} finally {
				await handle.close();
			}
		});

		test("listToolEventsForRun is scoped to one run and uncapped (backfill source)", async () => {
			const { handle, events, runId } = await open();
			try {
				for (let seq = 1; seq <= 5; seq++) {
					await append(events, runId, seq, "tool_use");
				}
				const rows = await events.listToolEventsForRun(runId);
				expect(rows.map((r) => r.sandboxEventSeq)).toEqual([1, 2, 3, 4, 5]);
			} finally {
				await handle.close();
			}
		});

		test("payloadKeyHistory counts every matching row past the listByKind window", async () => {
			const { handle, events, runId } = await open();
			try {
				const append1 = (seq: number, fingerprint: string, ts: string) =>
					events.append({
						runId,
						sandboxEventSeq: seq,
						ts,
						kind: "heal.dispatched",
						payload: { fingerprint },
					});
				// Two attempts for the fingerprint under test, oldest first.
				await append1(1, "fp-target", "2026-05-01T00:00:00.000Z");
				await append1(2, "fp-target", "2026-05-01T01:00:00.000Z");
				// 600 unrelated dispatches scroll the target rows out of the 500-row
				// newest-first window listByKind returns (warren-55cf).
				for (let i = 0; i < 600; i++) {
					await append1(
						100 + i,
						`fp-noise-${i}`,
						`2026-06-01T00:00:00.${String(i).padStart(3, "0")}Z`,
					);
				}

				const windowed = await events.listByKind("heal.dispatched");
				expect(windowed.length).toBe(500);
				expect(
					windowed.some(
						(r) => (r.payloadJson as { fingerprint?: string }).fingerprint === "fp-target",
					),
				).toBe(false);

				const history = await events.payloadKeyHistory(
					"heal.dispatched",
					"fingerprint",
					"fp-target",
				);
				expect(history.count).toBe(2);
				expect(history.lastTs).toBe("2026-05-01T01:00:00.000Z");
			} finally {
				await handle.close();
			}
		});

		test("payloadKeyHistory ignores other kinds and unknown fingerprints", async () => {
			const { handle, events, runId } = await open();
			try {
				await events.append({
					runId,
					sandboxEventSeq: 1,
					ts: "2026-05-01T00:00:00.000Z",
					kind: "other.kind",
					payload: { fingerprint: "fp-a" },
				});
				expect(await events.payloadKeyHistory("heal.dispatched", "fingerprint", "fp-a")).toEqual({
					count: 0,
					lastTs: null,
				});
				expect(await events.payloadKeyHistory("other.kind", "fingerprint", "fp-a")).toEqual({
					count: 1,
					lastTs: "2026-05-01T00:00:00.000Z",
				});
			} finally {
				await handle.close();
			}
		});

		test("nullable stream column round-trips as null", async () => {
			const { handle, events, runId } = await open();
			try {
				const row = await events.append({
					runId,
					sandboxEventSeq: 1,
					ts: "2026-05-08T12:00:00.000Z",
					kind: "system",
					payload: {},
				});
				expect(row.stream).toBeNull();
			} finally {
				await handle.close();
			}
		});

		test("origin round-trips and defaults to null (warren-5a07)", async () => {
			const { handle, events, runId } = await open();
			try {
				const withOrigin = await events.append({
					runId,
					sandboxEventSeq: 1,
					ts: "2026-05-08T12:00:00.000Z",
					kind: "text",
					origin: "agent",
					payload: {},
				});
				const withoutOrigin = await events.append({
					runId,
					sandboxEventSeq: 2,
					ts: "2026-05-08T12:00:01.000Z",
					kind: "text",
					payload: {},
				});
				expect(withOrigin.origin).toBe("agent");
				expect(withoutOrigin.origin).toBeNull();
			} finally {
				await handle.close();
			}
		});
		test("listUsageEvents returns exactly the usage envelopes (warren-5dd5)", async () => {
			const { handle, events, runId } = await open();
			try {
				const types = [
					"turn_start",
					"turn_end",
					"tool_execution_start",
					"tool_execution_end",
					"message_start",
					"message_end",
					"agent_end",
					"result",
				];
				for (const [i, type] of types.entries()) {
					await events.append({
						runId,
						sandboxEventSeq: i + 1,
						ts: new Date(2026, 4, 8, 12, 0, i).toISOString(),
						kind: "state_change",
						stream: "system",
						payload: { type, usage: { input_tokens: 1 } },
					});
				}
				// Off-carrier rows sharing the usage types must stay excluded:
				// wrong kind, wrong stream, and another run's envelope.
				await events.append({
					runId,
					sandboxEventSeq: 100,
					ts: new Date(2026, 4, 8, 12, 1, 0).toISOString(),
					kind: "state_change",
					stream: "stdout",
					payload: { type: "turn_end" },
				});
				await events.append({
					runId,
					sandboxEventSeq: 101,
					ts: new Date(2026, 4, 8, 12, 1, 1).toISOString(),
					kind: "text",
					stream: "system",
					payload: { type: "turn_end" },
				});

				const rows = await events.listUsageEvents([runId]);
				expect(rows.map((r) => (r.payloadJson as { type?: string }).type)).toEqual([
					"turn_end",
					"result",
				]);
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
