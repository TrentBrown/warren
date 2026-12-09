/**
 * Migration 0061 (sqlite) / 0056 (postgres) — per-run event order (warren#26).
 *
 * Each test takes a freshly migrated database, puts `events` back in its old
 * shape (no `source_seq`, a plain `events_run_seq_idx`), plants rows the old
 * `max(seq) + 1` allocation produced (ties, a late Warren row, gaps), replays
 * the new migration's SQL, and checks:
 *
 *   - `source_seq` copies the old seq for bridge rows (non-null `origin`) only;
 *   - each run is renumbered in id (insertion) order with a running maximum:
 *     a tie or a late row moves up past the rows inserted before it, a run
 *     with neither keeps every value, and no value moves down;
 *   - `events_run_seq_idx` is UNIQUE afterwards.
 *
 * Postgres runs when `WARREN_TEST_PG_URL` is set (`bun run test:pg`).
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PostgresWarrenDb, SqliteWarrenDb } from "../client.ts";
import { createRepos } from "../repos/index.ts";
import { isPostgresTestEnabled, withDb } from "../testing.ts";

const SQLITE_SQL = join(import.meta.dir, "0061_red_rogue.sql");
const POSTGRES_SQL = join(import.meta.dir, "postgres", "0056_nosy_bug.sql");

/** Old rows: [run, old seq, origin]. Insertion order is the id order. */
const OLD_ROWS: ReadonlyArray<readonly ["a" | "b", number, string | null]> = [
	["a", 1, "warren"],
	["a", 2, "warren"],
	["a", 2, null], // a steer that tied with the agent's next event
	["a", 3, "agent"],
	["a", 10, "warren"], // the sandbox skipped dropped noise deltas
	["a", 3, null], // a Warren row stored late, after seq 10 (a reader past 10 missed it)
	["a", 11, "warren"],
	["b", 5, "warren"], // a run without ties keeps every value
	["b", 7, "warren"],
	["b", 9, null],
];

/** Expected [run, new seq, source_seq], in (run, new seq) order. */
const EXPECTED = [
	["a", 1, 1],
	["a", 2, 2],
	["a", 3, null],
	["a", 4, 3],
	["a", 10, 10],
	["a", 11, null], // the late row now sits above every row inserted before it
	["a", 12, 11],
	["b", 5, 5],
	["b", 7, 7],
	["b", 9, null],
];

function statements(path: string): string[] {
	return readFileSync(path, "utf8")
		.split("--> statement-breakpoint")
		.map((s) => s.trim())
		.filter((s) => s.length > 0);
}

/** Two runs to hang the events on; returns the run ids keyed a/b. */
async function seedRuns(db: SqliteWarrenDb | PostgresWarrenDb): Promise<Record<"a" | "b", string>> {
	const repos = createRepos(db);
	await repos.agents.upsert({ name: "refactor-bot", renderedJson: {} });
	const project = await repos.projects.create({
		gitUrl: "https://github.com/x/y.git",
		localPath: "/data/projects/x/y",
		defaultBranch: "main",
	});
	const run = async (): Promise<string> =>
		(
			await repos.runs.create({
				agentName: "refactor-bot",
				projectId: project.id,
				renderedAgentJson: {},
				prompt: "x",
				trigger: "manual",
			})
		).id;
	return { a: await run(), b: await run() };
}

describe("event seq backfill migration (warren#26)", () => {
	test("sqlite: renumbers ties, copies source_seq by origin, makes the index unique", async () => {
		await using handle = await withDb({ dialect: "sqlite" });
		const db = handle.db as SqliteWarrenDb;
		const ids = await seedRuns(db);
		const raw = db.raw;
		raw.exec("DROP INDEX `events_run_seq_idx`");
		raw.exec("ALTER TABLE `events` DROP COLUMN `source_seq`");
		raw.exec("CREATE INDEX `events_run_seq_idx` ON `events` (`run_id`,`sandbox_event_seq`)");
		const insert = raw.prepare(
			"INSERT INTO events (run_id, sandbox_event_seq, ts, kind, origin, payload_json) VALUES (?, ?, '2026-12-01T00:00:00Z', 'text', ?, '{}')",
		);
		for (const [run, seq, origin] of OLD_ROWS) insert.run(ids[run], seq, origin);

		for (const stmt of statements(SQLITE_SQL)) raw.exec(stmt);

		const rows = raw
			.query<{ run_id: string; seq: number; source_seq: number | null }, [string]>(
				"SELECT run_id, sandbox_event_seq AS seq, source_seq FROM events ORDER BY run_id = ? DESC, sandbox_event_seq",
			)
			.all(ids.a);
		expect(rows.map((r) => [r.run_id === ids.a ? "a" : "b", r.seq, r.source_seq])).toEqual(
			EXPECTED,
		);
		const index = raw
			.query<{ sql: string }, []>(
				"SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'events_run_seq_idx'",
			)
			.get();
		expect(index?.sql).toContain("CREATE UNIQUE INDEX");
	});

	test.skipIf(!isPostgresTestEnabled())(
		"postgres: renumbers ties, copies source_seq by origin, makes the index unique",
		async () => {
			await using handle = await withDb({ dialect: "postgres" });
			const db = handle.db as PostgresWarrenDb;
			const ids = await seedRuns(db);
			const pool = db.raw;
			await pool.query('DROP INDEX "events_run_seq_idx"');
			await pool.query('ALTER TABLE "events" DROP COLUMN "source_seq"');
			await pool.query(
				'CREATE INDEX "events_run_seq_idx" ON "events" ("run_id", "sandbox_event_seq")',
			);
			for (const [run, seq, origin] of OLD_ROWS) {
				await pool.query(
					"INSERT INTO events (run_id, sandbox_event_seq, ts, kind, origin, payload_json) VALUES ($1, $2, '2026-12-01T00:00:00Z', 'text', $3, '{}'::jsonb)",
					[ids[run], seq, origin],
				);
			}

			for (const stmt of statements(POSTGRES_SQL)) await pool.query(stmt);

			const rows = await pool.query<{ run_id: string; seq: number; source_seq: number | null }>(
				"SELECT run_id, sandbox_event_seq AS seq, source_seq FROM events ORDER BY run_id = $1 DESC, sandbox_event_seq",
				[ids.a],
			);
			expect(rows.rows.map((r) => [r.run_id === ids.a ? "a" : "b", r.seq, r.source_seq])).toEqual(
				EXPECTED,
			);
			const index = await pool.query<{ indexdef: string }>(
				"SELECT indexdef FROM pg_indexes WHERE indexname = 'events_run_seq_idx' AND schemaname = current_schema()",
			);
			expect(index.rows[0]?.indexdef).toContain("CREATE UNIQUE INDEX");
		},
	);
});
