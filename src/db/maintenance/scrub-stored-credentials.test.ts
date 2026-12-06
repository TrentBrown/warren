import { describe, expect, test } from "bun:test";
import { buildPersistedEnvSecretPattern } from "../../observability/event-scrub.ts";
import type { AnyWarrenDb, SqliteDrizzleDb } from "../client.ts";
import { AgentsRepo } from "../repos/agents.ts";
import { DrizzleAdapter } from "../repos/drizzle-adapter.ts";
import { EventsRepo } from "../repos/events.ts";
import { ProjectsRepo } from "../repos/projects.ts";
import { RunsRepo } from "../repos/runs.ts";
import { ToolCallsRepo } from "../repos/tool-calls.ts";
import { isPostgresTestEnabled, withDb } from "../testing.ts";
import { type ScrubBatchProgress, scrubStoredCredentials } from "./scrub-stored-credentials.ts";

/** warren#18: rewrite rows stored raw before warren#8 through the persisted scrub. */

// Fabricated values. None is a real credential.
const SHAPED_TOKEN = `ghs_${"A".repeat(36)}`;
const ENV_SECRET = "oauth-value-0123456789abcdef";
const ENV = { CLAUDE_CODE_OAUTH_TOKEN: ENV_SECRET, GITHUB_SERVER_URL: "https://github.com" };
const PATTERN = buildPersistedEnvSecretPattern(ENV);
const NO_SLEEP = async (): Promise<void> => {};

/** Raw payloads as a pre-warren#8 server stored them. */
const RAW_PAYLOADS: ReadonlyArray<{ kind: string; payload: unknown }> = [
	{ kind: "stdout", payload: { type: "text", text: `token ${SHAPED_TOKEN} printed` } },
	{ kind: "tool_use", payload: { input: { command: `echo ${ENV_SECRET}` } } },
	{ kind: "system", payload: { headers: { authorization: "Bearer opaque" } } },
	{
		kind: "stderr",
		payload: { line: "clone https://x-access-token:hunter2hunter2@github.com/a/b" },
	},
	{ kind: "stdout", payload: { type: "text", text: "nothing secret, see https://github.com/a/b" } },
	{
		kind: "delivery.authorized",
		payload: {
			authorization: {
				commit: "0123456789abcdef0123456789abcdef01234567",
				branch: "warren/run-1",
				openPr: true,
				expectedRemoteSha: null,
				authorizedAt: "2026-12-05T00:00:00.000Z",
			},
		},
	},
];
const DIRTY = 4;
const PG_CASE_TIMEOUT_MS = 30_000;

function suite(dialect: "sqlite" | "postgres"): void {
	// Each Postgres case migrates a fresh schema first (seconds on a loaded
	// host), so it gets more than bun's 5 s default; SQLite keeps the default.
	const timeoutMs = dialect === "postgres" ? PG_CASE_TIMEOUT_MS : undefined;
	const dialectTest = (name: string, fn: () => Promise<void>): void => {
		test(name, fn, timeoutMs);
	};
	describe(`scrubStoredCredentials (${dialect})`, () => {
		const open = async () => {
			const handle = await withDb({ dialect });
			const adapter = DrizzleAdapter.for(handle.db);
			await new AgentsRepo(adapter).upsert({ name: "refactor-bot", renderedJson: {} });
			const project = await new ProjectsRepo(adapter).create({
				gitUrl: "https://github.com/x/y.git",
				localPath: "/data/projects/x/y",
				defaultBranch: "main",
			});
			const runs = new RunsRepo(adapter);
			const newRun = async () =>
				(
					await runs.create({
						agentName: "refactor-bot",
						projectId: project.id,
						renderedAgentJson: {},
						prompt: "x",
						trigger: "manual",
					})
				).id;
			return { handle, db: handle.db, adapter, newRun };
		};

		/** Insert a row the way a pre-warren#8 server did: no scrub. */
		const insertRaw = async (
			adapter: DrizzleAdapter,
			runId: string,
			seq: number,
			kind: string,
			payload: unknown,
		): Promise<void> => {
			await (adapter.drizzle as SqliteDrizzleDb).insert(adapter.schema.events).values({
				runId,
				sandboxEventSeq: seq,
				ts: new Date(Date.UTC(2026, 10, 1, 0, 0, seq)).toISOString(),
				kind,
				stream: "stdout",
				payloadJson: payload,
			});
		};

		const seedRaw = async (adapter: DrizzleAdapter, runId: string): Promise<void> => {
			for (const [i, row] of RAW_PAYLOADS.entries()) {
				await insertRaw(adapter, runId, i + 1, row.kind, row.payload);
			}
		};

		const storedPayloads = async (db: AnyWarrenDb, runId: string): Promise<unknown[]> =>
			(
				await new EventsRepo(DrizzleAdapter.for(db), { envSecretPattern: null }).listByRun(runId)
			).map((row) => row.payloadJson);

		dialectTest("rewrites raw rows to exactly what append stores now", async () => {
			const { handle, db, adapter, newRun } = await open();
			try {
				const rawRun = await newRun();
				const appendedRun = await newRun();
				await seedRaw(adapter, rawRun);
				const events = new EventsRepo(adapter, { envSecretPattern: PATTERN });
				for (const [i, row] of RAW_PAYLOADS.entries()) {
					await events.append({
						runId: appendedRun,
						sandboxEventSeq: i + 1,
						ts: new Date().toISOString(),
						kind: row.kind,
						payload: row.payload,
					});
				}

				const [report] = await scrubStoredCredentials(db, {
					tables: ["events"],
					dryRun: false,
					envSecretPattern: PATTERN,
					sleep: NO_SLEEP,
				});

				expect(report?.changed).toBe(DIRTY);
				expect(report?.runs).toBe(1);
				const scrubbed = await storedPayloads(db, rawRun);
				expect(scrubbed).toEqual(await storedPayloads(db, appendedRun));
				const text = JSON.stringify(scrubbed);
				for (const secret of [SHAPED_TOKEN, ENV_SECRET, "opaque", "hunter2hunter2"]) {
					expect(text).not.toContain(secret);
				}
				// Clean rows and the delivery audit record are left as they were.
				expect(scrubbed[4]).toEqual(RAW_PAYLOADS[4]?.payload);
				expect(scrubbed[5]).toEqual(RAW_PAYLOADS[5]?.payload);
			} finally {
				await handle.close();
			}
		});

		dialectTest(
			"dry run reports counts, kinds and runs, writes nothing and prints no value",
			async () => {
				const { handle, db, adapter, newRun } = await open();
				try {
					const runId = await newRun();
					await seedRaw(adapter, runId);
					// A second run with only clean rows: scanned, but not counted in runs or byKind.
					const cleanRun = await newRun();
					await insertRaw(adapter, cleanRun, 1, "stdout", { text: "clean" });
					await insertRaw(adapter, cleanRun, 2, "result", { text: "also clean" });
					const reports = await scrubStoredCredentials(db, {
						dryRun: true,
						envSecretPattern: PATTERN,
						sleep: NO_SLEEP,
					});
					const events = reports.find((r) => r.table === "events");
					// `runs` and `byKind` count changed rows only.
					expect(events).toEqual({
						table: "events",
						afterId: 0,
						throughId: RAW_PAYLOADS.length + 2,
						lastId: RAW_PAYLOADS.length + 2,
						scanned: RAW_PAYLOADS.length + 2,
						changed: DIRTY,
						runs: 1,
						byKind: { stdout: 1, tool_use: 1, system: 1, stderr: 1 },
					});
					expect(await storedPayloads(db, runId)).toEqual(RAW_PAYLOADS.map((r) => r.payload));
					const text = JSON.stringify(reports);
					for (const secret of [SHAPED_TOKEN, ENV_SECRET, "opaque", "hunter2hunter2"]) {
						expect(text).not.toContain(secret);
					}
				} finally {
					await handle.close();
				}
			},
		);

		dialectTest("a second pass changes nothing", async () => {
			const { handle, db, adapter, newRun } = await open();
			try {
				await seedRaw(adapter, await newRun());
				const options = { dryRun: false, envSecretPattern: PATTERN, sleep: NO_SLEEP };
				await scrubStoredCredentials(db, options);
				const again = await scrubStoredCredentials(db, options);
				expect(again.map((r) => r.changed)).toEqual([0, 0]);
				expect(again.find((r) => r.table === "events")?.scanned).toBe(RAW_PAYLOADS.length);
			} finally {
				await handle.close();
			}
		});

		dialectTest("resumes after a reported batch and pauses only between batches", async () => {
			const { handle, db, adapter, newRun } = await open();
			try {
				const runId = await newRun();
				await seedRaw(adapter, runId);
				const batches: ScrubBatchProgress[] = [];
				const pauses: number[] = [];
				// Stop after the first batch, as an interrupted pass would.
				const interrupted = scrubStoredCredentials(db, {
					tables: ["events"],
					dryRun: false,
					envSecretPattern: PATTERN,
					batchSize: 2,
					pauseMs: 7,
					onBatch: (progress) => {
						batches.push(progress);
						throw new Error("interrupted");
					},
				});
				await expect(interrupted).rejects.toThrow("interrupted");
				const resumePoint = batches[0]?.lastId ?? 0;

				const [report] = await scrubStoredCredentials(db, {
					tables: ["events"],
					afterId: resumePoint,
					dryRun: false,
					envSecretPattern: PATTERN,
					batchSize: 2,
					pauseMs: 7,
					onBatch: (progress) => batches.push(progress),
					sleep: async (ms) => {
						pauses.push(ms);
					},
				});

				expect(report?.afterId).toBe(resumePoint);
				expect(report?.scanned).toBe(RAW_PAYLOADS.length - 2);
				expect(report?.lastId).toBe(report?.throughId);
				expect(batches.map((b) => b.scanned)).toEqual([2, 2, 2]);
				expect(pauses).toEqual([7]);
				const text = JSON.stringify(await storedPayloads(db, runId));
				expect(text).not.toContain(SHAPED_TOKEN);
				expect(text).not.toContain(ENV_SECRET);
			} finally {
				await handle.close();
			}
		});

		dialectTest("stops at the highest id it saw at the start", async () => {
			const { handle, db, adapter, newRun } = await open();
			try {
				const runId = await newRun();
				await seedRaw(adapter, runId);
				let seq = 100;
				const [report] = await scrubStoredCredentials(db, {
					tables: ["events"],
					dryRun: false,
					envSecretPattern: PATTERN,
					batchSize: 2,
					sleep: async () => {
						// A row the server appends mid-pass (scrubbed on insert since warren#8).
						seq += 1;
						await insertRaw(adapter, runId, seq, "stdout", { text: "late" });
					},
				});
				expect(report?.scanned).toBe(RAW_PAYLOADS.length);
				expect(report?.lastId).toBe(report?.throughId);
			} finally {
				await handle.close();
			}
		});

		dialectTest("reads each table's ceiling when that table's pass begins", async () => {
			const { handle, db, adapter, newRun } = await open();
			try {
				const runId = await newRun();
				await seedRaw(adapter, runId);
				const toolCalls = new ToolCallsRepo(adapter);
				const recordUse = (seq: number) =>
					toolCalls.recordUse({
						runId,
						seq,
						ts: new Date().toISOString(),
						toolName: "Bash",
						command: `echo ${seq}`,
						filePaths: [],
						toolUseId: `tu_${seq}`,
					});
				await recordUse(1);
				let seq = 1;
				const reports = await scrubStoredCredentials(db, {
					dryRun: false,
					envSecretPattern: PATTERN,
					batchSize: 2,
					onBatch: (progress) => {
						if (progress.table === "events") seq += 1;
					},
					sleep: async () => {
						// The server records a tool call while the events table is scanned.
						await recordUse(seq);
					},
				});
				// 2 rows recorded during the events pass are inside the tool_calls
				// ceiling; the 1 recorded during the tool_calls pass is not.
				const ids = (await toolCalls.listForRuns([runId])).rows
					.map((row) => row.id)
					.sort((a, b) => a - b);
				expect(ids).toHaveLength(4);
				expect(reports.find((r) => r.table === "tool_calls")).toMatchObject({
					throughId: ids[2],
					lastId: ids[2],
					scanned: 3,
				});
			} finally {
				await handle.close();
			}
		});

		dialectTest("scrubs tool_calls command and file paths copied from raw payloads", async () => {
			const { handle, db, adapter, newRun } = await open();
			try {
				const runId = await newRun();
				const toolCalls = new ToolCallsRepo(adapter);
				await toolCalls.recordUse({
					runId,
					seq: 1,
					ts: new Date().toISOString(),
					toolName: "Bash",
					command: `curl -H "Authorization: Bearer ${SHAPED_TOKEN}" https://api.example.com`,
					filePaths: [`/tmp/${ENV_SECRET}/notes.md`],
					toolUseId: "tu_1",
				});
				await toolCalls.recordUse({
					runId,
					seq: 2,
					ts: new Date().toISOString(),
					toolName: "Read",
					command: null,
					filePaths: ["/src/index.ts"],
					toolUseId: "tu_2",
				});

				const [report] = await scrubStoredCredentials(db, {
					tables: ["tool_calls"],
					dryRun: false,
					envSecretPattern: PATTERN,
					sleep: NO_SLEEP,
				});

				expect(report).toMatchObject({ table: "tool_calls", scanned: 2, changed: 1, runs: 1 });
				const { rows } = await toolCalls.listForRuns([runId]);
				expect(rows.map((r) => [r.command, r.filePaths])).toEqual([
					[
						'curl -H "Authorization: Bearer [redacted]" https://api.example.com',
						["/tmp/[redacted]/notes.md"],
					],
					[null, ["/src/index.ts"]],
				]);
			} finally {
				await handle.close();
			}
		});

		if (dialect === "postgres") {
			dialectTest(
				"a batch waits for a row lock another transaction holds, and both writes land",
				async () => {
					const { handle, db, adapter, newRun } = await open();
					try {
						const runId = await newRun();
						const toolCalls = new ToolCallsRepo(adapter);
						await toolCalls.recordUse({
							runId,
							seq: 1,
							ts: new Date().toISOString(),
							toolName: "Bash",
							command: `echo ${SHAPED_TOKEN}`,
							filePaths: [],
							toolUseId: "tu_1",
						});
						if (db.dialect !== "postgres") throw new Error("expected postgres");
						// The server's tool_result join holds the row lock in an open transaction.
						const server = await db.raw.connect();
						await server.query("BEGIN");
						await server.query("UPDATE tool_calls SET is_error = true WHERE tool_use_id = 'tu_1'");
						const started = performance.now();
						const pass = scrubStoredCredentials(db, {
							tables: ["tool_calls"],
							dryRun: false,
							envSecretPattern: PATTERN,
							sleep: NO_SLEEP,
						});
						await Bun.sleep(300);
						await server.query("COMMIT");
						server.release();
						const [report] = await pass;
						expect(performance.now() - started).toBeGreaterThanOrEqual(300);
						expect(report).toMatchObject({ changed: 1 });
						const { rows } = await toolCalls.listForRuns([runId]);
						expect(rows[0]).toMatchObject({ isError: true, command: "echo [redacted]" });
					} finally {
						await handle.close();
					}
				},
			);
		}

		dialectTest("refuses afterId with more than one table", async () => {
			const { handle, db } = await open();
			try {
				await expect(
					scrubStoredCredentials(db, { dryRun: true, envSecretPattern: null, afterId: 3 }),
				).rejects.toThrow("afterId needs exactly one table");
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
