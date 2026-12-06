/**
 * warren#18: the credential backfill on a SQLite file beside a live server,
 * under write contention, and across interruptions and reruns. The
 * dialect-generic cases are in `scrub-stored-credentials.test.ts`.
 */

import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPersistedEnvSecretPattern } from "../../observability/event-scrub.ts";
import { openDatabase, type SqliteDrizzleDb } from "../client.ts";
import { DrizzleAdapter } from "../repos/drizzle-adapter.ts";
import { EventsRepo } from "../repos/events.ts";
import { createRepos } from "../repos/index.ts";
import { withDb } from "../testing.ts";
import { type ScrubBatchProgress, scrubStoredCredentials } from "./scrub-stored-credentials.ts";

// Fabricated values. None is a real credential.
const SHAPED_TOKEN = `ghs_${"A".repeat(36)}`;
const PATTERN = buildPersistedEnvSecretPattern({
	CLAUDE_CODE_OAUTH_TOKEN: "oauth-value-0123456789abcdef",
});
const NO_SLEEP = async (): Promise<void> => {};

describe("scrubStoredCredentials beside a live server (sqlite file)", () => {
	test("a second connection appends between batches while the pass rewrites rows", async () => {
		const dir = mkdtempSync(join(tmpdir(), "warren-scrub-live-"));
		const path = join(dir, "warren.db");
		const server = await openDatabase({ path });
		try {
			const repos = createRepos(server);
			await repos.agents.upsert({ name: "bot", renderedJson: {} });
			const project = await repos.projects.create({
				gitUrl: "https://github.com/x/y.git",
				localPath: "/data/projects/x/y",
				defaultBranch: "main",
			});
			const { id: runId } = await repos.runs.create({
				agentName: "bot",
				projectId: project.id,
				renderedAgentJson: {},
				prompt: "x",
				trigger: "manual",
			});
			const serverAdapter = DrizzleAdapter.for(server);
			for (let seq = 1; seq <= 10; seq += 1) {
				await (serverAdapter.drizzle as SqliteDrizzleDb)
					.insert(serverAdapter.schema.events)
					.values({
						runId,
						sandboxEventSeq: seq,
						ts: new Date(Date.UTC(2026, 10, 1, 0, 0, seq)).toISOString(),
						kind: "stdout",
						stream: "stdout",
						payloadJson: { text: `token ${SHAPED_TOKEN}` },
					});
			}
			const serverEvents = new EventsRepo(serverAdapter, { envSecretPattern: PATTERN });
			let seq = 100;
			const maintenance = await openDatabase({ path, skipMigrations: true });
			try {
				const [report] = await scrubStoredCredentials(maintenance, {
					tables: ["events"],
					dryRun: false,
					envSecretPattern: PATTERN,
					batchSize: 3,
					sleep: async () => {
						seq += 1;
						await serverEvents.append({
							runId,
							sandboxEventSeq: seq,
							ts: new Date().toISOString(),
							kind: "stdout",
							payload: { text: `live ${SHAPED_TOKEN}` },
						});
					},
				});
				expect(report).toMatchObject({ scanned: 10, changed: 10 });
			} finally {
				await maintenance.close();
			}
			const stored = await new EventsRepo(serverAdapter, { envSecretPattern: null }).listByRun(
				runId,
			);
			expect(stored).toHaveLength(13);
			expect(JSON.stringify(stored.map((row) => row.payloadJson))).not.toContain(SHAPED_TOKEN);
		} finally {
			await server.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("scrubStoredCredentials under write contention (sqlite file)", () => {
	const setup = async (rows: number) => {
		const dir = mkdtempSync(join(tmpdir(), "warren-scrub-contention-"));
		const path = join(dir, "warren.db");
		const db = await openDatabase({ path });
		const repos = createRepos(db);
		await repos.agents.upsert({ name: "bot", renderedJson: {} });
		const project = await repos.projects.create({
			gitUrl: "https://github.com/x/y.git",
			localPath: "/data/projects/x/y",
			defaultBranch: "main",
		});
		const { id: runId } = await repos.runs.create({
			agentName: "bot",
			projectId: project.id,
			renderedAgentJson: {},
			prompt: "x",
			trigger: "manual",
		});
		const insert = db.raw.prepare(
			"INSERT INTO events (run_id, sandbox_event_seq, ts, kind, stream, payload_json) VALUES (?, ?, ?, 'stdout', 'stdout', ?)",
		);
		db.raw.exec("BEGIN");
		for (let seq = 1; seq <= rows; seq += 1) {
			insert.run(
				runId,
				seq,
				"2026-11-01T00:00:00.000Z",
				JSON.stringify({ text: `${seq} ${SHAPED_TOKEN}` }),
			);
		}
		db.raw.exec("COMMIT");
		const cleanup = async () => {
			await db.close();
			rmSync(dir, { recursive: true, force: true });
		};
		return { path, db, runId, cleanup };
	};

	/** A "server" process writing events to the file with warren's busy timeout. */
	const spawnServer = (path: string, runId: string, script: string) =>
		Bun.spawn(
			[
				"bun",
				"-e",
				`import { Database } from "bun:sqlite";
				const db = new Database(${JSON.stringify(path)});
				db.exec("PRAGMA busy_timeout = 5000");
				const insert = db.prepare("INSERT INTO events (run_id, sandbox_event_seq, ts, kind, stream, payload_json) VALUES (${JSON.stringify(runId).replaceAll('"', "'")}, ?, '2026-11-02T00:00:00.000Z', 'stdout', 'stdout', '{}')");
				${script}
				db.close();`,
			],
			{ stdout: "pipe", stderr: "pipe" },
		);

	test("a batch write waits for the server's open write transaction", async () => {
		const { path, db, runId, cleanup } = await setup(4);
		try {
			const server = spawnServer(
				path,
				runId,
				`db.exec("BEGIN IMMEDIATE"); insert.run(10001); console.log("locked"); await Bun.sleep(300); db.exec("COMMIT");`,
			);
			const reader = server.stdout.getReader();
			expect(new TextDecoder().decode((await reader.read()).value)).toContain("locked");
			reader.releaseLock();
			const started = performance.now();
			const [report] = await scrubStoredCredentials(db, {
				tables: ["events"],
				dryRun: false,
				envSecretPattern: PATTERN,
				sleep: NO_SLEEP,
			});
			expect(performance.now() - started).toBeGreaterThanOrEqual(250);
			expect(report).toMatchObject({ changed: 4 });
			expect(await server.exited).toBe(0);
			const count = db.raw.query<{ n: number }, []>("SELECT count(*) AS n FROM events").get();
			expect(count?.n).toBe(5);
		} finally {
			await cleanup();
		}
	});

	test("server writes in a tight loop during the pass all land", async () => {
		const { path, db, runId, cleanup } = await setup(3000);
		try {
			// Autocommit inserts for 400 ms, so the pass runs inside the window.
			const server = spawnServer(
				path,
				runId,
				`console.log("started"); let seq = 20000; const end = performance.now() + 400;
				while (performance.now() < end) { seq += 1; insert.run(seq); }
				console.log(seq - 20000);`,
			);
			const reader = server.stdout.getReader();
			const decoder = new TextDecoder();
			let stdout = decoder.decode((await reader.read()).value);
			expect(stdout).toContain("started");
			const [report] = await scrubStoredCredentials(db, {
				tables: ["events"],
				dryRun: false,
				envSecretPattern: PATTERN,
				batchSize: 1000,
				pauseMs: 0,
			});
			expect(await server.exited).toBe(0);
			expect(await new Response(server.stderr).text()).toBe("");
			for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
				stdout += decoder.decode(chunk.value);
			}
			const written = Number(stdout.trim().split("\n").at(-1));
			expect(written).toBeGreaterThan(0);
			// Server rows that landed before the ceiling was read are scanned too (and clean).
			expect(report?.changed).toBe(3000);
			expect(report?.scanned).toBeGreaterThanOrEqual(3000);
			expect(report?.scanned).toBeLessThanOrEqual(3000 + written);
			const count = db.raw.query<{ n: number }, []>("SELECT count(*) AS n FROM events").get();
			expect(count?.n).toBe(3000 + written);
		} finally {
			await cleanup();
		}
	});
});

describe("scrubStoredCredentials interruption and reruns (sqlite)", () => {
	const openWithRows = async (count: number) => {
		const handle = await withDb({ dialect: "sqlite" });
		const repos = createRepos(handle.db);
		await repos.agents.upsert({ name: "bot", renderedJson: {} });
		const project = await repos.projects.create({
			gitUrl: "https://github.com/x/y.git",
			localPath: "/data/projects/x/y",
			defaultBranch: "main",
		});
		const { id: runId } = await repos.runs.create({
			agentName: "bot",
			projectId: project.id,
			renderedAgentJson: {},
			prompt: "x",
			trigger: "manual",
		});
		const insert = handle.db.raw.prepare(
			"INSERT INTO events (run_id, sandbox_event_seq, ts, kind, stream, payload_json) VALUES (?, ?, ?, 'stdout', 'stdout', ?)",
		);
		for (let seq = 1; seq <= count; seq += 1) {
			insert.run(
				runId,
				seq,
				"2026-11-01T00:00:00.000Z",
				JSON.stringify({ text: `${seq} ${SHAPED_TOKEN}` }),
			);
		}
		const rawPayloads = (): string[] =>
			handle.db.raw
				.query<{ p: string }, []>("SELECT payload_json AS p FROM events ORDER BY id")
				.all()
				.map((row) => row.p);
		return { handle, rawPayloads };
	};

	test("a batch interrupted mid-transaction leaves its rows raw, and a rerun finishes", async () => {
		const { handle, rawPayloads } = await openWithRows(6);
		try {
			// The update of row 5 aborts the second batch (rows 4-6) after row 4 was written.
			handle.db.raw.exec(
				"CREATE TRIGGER interrupt_batch BEFORE UPDATE ON events WHEN NEW.id = 5 BEGIN SELECT RAISE(ABORT, 'interrupted'); END",
			);
			const batches: ScrubBatchProgress[] = [];
			await expect(
				scrubStoredCredentials(handle.db, {
					tables: ["events"],
					dryRun: false,
					envSecretPattern: PATTERN,
					batchSize: 3,
					onBatch: (progress) => batches.push(progress),
					sleep: NO_SLEEP,
				}),
			).rejects.toThrow("interrupted");
			expect(batches.map((b) => b.lastId)).toEqual([3]);
			const afterInterrupt = rawPayloads();
			expect(afterInterrupt.slice(0, 3).join("")).not.toContain(SHAPED_TOKEN);
			for (const payload of afterInterrupt.slice(3)) expect(payload).toContain(SHAPED_TOKEN);

			handle.db.raw.exec("DROP TRIGGER interrupt_batch");
			const [report] = await scrubStoredCredentials(handle.db, {
				tables: ["events"],
				afterId: batches[0]?.lastId ?? 0,
				dryRun: false,
				envSecretPattern: PATTERN,
				batchSize: 3,
				sleep: NO_SLEEP,
			});
			expect(report).toMatchObject({ scanned: 3, changed: 3 });
			expect(rawPayloads().join("")).not.toContain(SHAPED_TOKEN);
		} finally {
			await handle.close();
		}
	});

	test("a rerun over scrubbed rows performs no database write", async () => {
		const { handle } = await openWithRows(5);
		try {
			const options = { dryRun: false, envSecretPattern: PATTERN, batchSize: 2, sleep: NO_SLEEP };
			await scrubStoredCredentials(handle.db, options);
			const totalChanges = (): number =>
				handle.db.raw.query<{ n: number }, []>("SELECT total_changes() AS n").get()?.n ?? -1;
			const before = totalChanges();
			const reports = await scrubStoredCredentials(handle.db, options);
			expect(reports.map((r) => r.changed)).toEqual([0, 0]);
			expect(totalChanges()).toBe(before);
		} finally {
			await handle.close();
		}
	});

	test("refuses a batch size or pause outside its bounds before reading", async () => {
		const { handle } = await openWithRows(1);
		try {
			const base = { dryRun: true, envSecretPattern: PATTERN, sleep: NO_SLEEP };
			await expect(scrubStoredCredentials(handle.db, { ...base, batchSize: 1001 })).rejects.toThrow(
				"batchSize must be an integer from 1 to 1000",
			);
			await expect(scrubStoredCredentials(handle.db, { ...base, pauseMs: 60_001 })).rejects.toThrow(
				"pauseMs must be an integer from 0 to 60000",
			);
		} finally {
			await handle.close();
		}
	});
});
