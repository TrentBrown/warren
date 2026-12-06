import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase, type SqliteDrizzleDb } from "../../db/client.ts";
import { createRepos } from "../../db/repos/index.ts";
import type { CliContext, EnvLike } from "../output.ts";
import { parseScrubEventsFlags, runScrubEvents } from "./db-scrub-events.ts";

// Fabricated values. None is a real credential.
const SHAPED_TOKEN = `ghp_${"B".repeat(36)}`;
const ENV_SECRET = "server-token-0123456789abcdef";
const KEY_SECRET = "opaque-header-value";
const USERINFO_SECRET = "hunter2hunter2cli";
/** The 4 distinct fabricated secrets the seeded rows carry, one per credential form. */
const SECRETS = [SHAPED_TOKEN, ENV_SECRET, KEY_SECRET, USERINFO_SECRET];

function capture(env: EnvLike): { context: CliContext; out: string[]; err: string[] } {
	const out: string[] = [];
	const err: string[] = [];
	return {
		context: {
			env,
			stdio: { stdout: { write: (c) => out.push(c) }, stderr: { write: (c) => err.push(c) } },
			spawn: async () => ({ stdout: "", stderr: "", exitCode: 0 }),
		},
		out,
		err,
	};
}

const lines = (out: string[]): Array<Record<string, unknown>> =>
	out
		.join("")
		.trim()
		.split("\n")
		.map((line) => JSON.parse(line) as Record<string, unknown>);

const sortedKeys = (value: unknown): string[] => Object.keys(value as object).sort();

const LINE_FIELDS: Readonly<Record<string, readonly string[]>> = {
	start: ["dialect", "dryRun", "envSecretNames", "event", "tables"],
	batch: ["changed", "event", "lastId", "scanned", "table"],
	done: ["dryRun", "event", "ok", "tables"],
};
const REPORT_FIELDS = [
	"afterId",
	"byKind",
	"changed",
	"lastId",
	"runs",
	"scanned",
	"table",
	"throughId",
];

/** Each output line carries exactly the documented fields, and `byKind` only kinds and counts. */
function expectOutputFields(line: Record<string, unknown>): void {
	expect(sortedKeys(line)).toEqual([...(LINE_FIELDS[String(line.event)] ?? [])]);
	if (line.event !== "done") return;
	for (const report of line.tables as Array<Record<string, unknown>>) {
		expect(sortedKeys(report)).toEqual(REPORT_FIELDS);
		for (const [kind, count] of Object.entries(report.byKind as object)) {
			expect(kind).toBe("stdout");
			expect(typeof count).toBe("number");
		}
	}
}

/** An `open` that records SQLite `total_changes()` across the command's connection. */
function writeCountingOpen() {
	let writes = -1;
	const open = async (url: string) => {
		const db = await openDatabase({ url, skipMigrations: true });
		if (db.dialect !== "sqlite") throw new Error("expected sqlite");
		const totalChanges = (): number =>
			db.raw.query<{ n: number }, []>("SELECT total_changes() AS n").get()?.n ?? -1;
		const before = totalChanges();
		const close = db.close;
		return {
			...db,
			close: async () => {
				writes = totalChanges() - before;
				await close();
			},
		};
	};
	return { open, writes: () => writes };
}

/** A file database holding one run with five raw (pre-warren#8) event rows, 4 of them carrying a secret. */
async function seedDb(path: string): Promise<void> {
	const db = await openDatabase({ path });
	try {
		const repos = createRepos(db);
		await repos.agents.upsert({ name: "bot", renderedJson: {} });
		const project = await repos.projects.create({
			gitUrl: "https://github.com/x/y.git",
			localPath: "/data/projects/x/y",
			defaultBranch: "main",
		});
		const run = await repos.runs.create({
			agentName: "bot",
			projectId: project.id,
			renderedAgentJson: {},
			prompt: "x",
			trigger: "manual",
		});
		const payloads = [
			{ text: `pushed with ${SHAPED_TOKEN}` },
			{ text: `env ${ENV_SECRET}` },
			{ headers: { authorization: KEY_SECRET } },
			{ text: `clone https://x:${USERINFO_SECRET}@github.com/a/b` },
			{ text: "clean" },
		];
		for (const [i, payloadJson] of payloads.entries()) {
			await (db.drizzle as SqliteDrizzleDb).insert(db.drizzle._.fullSchema.events).values({
				runId: run.id,
				sandboxEventSeq: i + 1,
				ts: new Date(Date.UTC(2026, 10, 1, 0, 0, i)).toISOString(),
				kind: "stdout",
				stream: "stdout",
				payloadJson,
			});
		}
	} finally {
		await db.close();
	}
}

describe("runScrubEvents", () => {
	const withTempDb = async (fn: (env: EnvLike) => Promise<void>): Promise<void> => {
		const dir = mkdtempSync(join(tmpdir(), "warren-scrub-events-"));
		try {
			const path = join(dir, "warren.db");
			await seedDb(path);
			await fn({ WARREN_DB_PATH: path, WARREN_API_TOKEN: ENV_SECRET });
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	};

	test("dry run prints counts and env names, no values, and writes nothing", async () => {
		await withTempDb(async (env) => {
			const { context, out, err } = capture(env);
			const result = await runScrubEvents(context, { dryRun: true }, { sleep: async () => {} });
			expect(result.exitCode).toBe(0);
			expect(err).toEqual([]);
			const output = lines(out);
			expect(output[0]).toMatchObject({
				event: "start",
				dryRun: true,
				dialect: "sqlite",
				envSecretNames: ["WARREN_API_TOKEN"],
			});
			const done = output.at(-1);
			expect(done).toMatchObject({ event: "done", ok: true, dryRun: true });
			expect(done?.tables).toMatchObject([
				{ table: "events", scanned: 5, changed: 4, runs: 1, byKind: { stdout: 4 } },
				{ table: "tool_calls", scanned: 0, changed: 0 },
			]);
			for (const secret of SECRETS) expect(out.join("")).not.toContain(secret);

			// Nothing was written: a real pass still finds the 4 rows.
			const again = capture(env);
			await runScrubEvents(again.context, { table: "events" }, { sleep: async () => {} });
			expect(lines(again.out).at(-1)?.tables).toMatchObject([{ changed: 4 }]);
		});
	});

	test("dry run output holds only report fields, and the pass performs no write", async () => {
		await withTempDb(async (env) => {
			const { context, out } = capture(env);
			const counter = writeCountingOpen();
			await runScrubEvents(
				context,
				{ dryRun: true, batchSize: "2" },
				{ open: counter.open, sleep: async () => {} },
			);
			expect(counter.writes()).toBe(0);
			for (const line of lines(out)) expectOutputFields(line);
		});
	});

	test("a real pass scrubs the rows and a rerun finds nothing left", async () => {
		await withTempDb(async (env) => {
			const first = capture(env);
			await runScrubEvents(first.context, { batchSize: "1" }, { sleep: async () => {} });
			const batches = lines(first.out).filter((l) => l.event === "batch");
			expect(batches.map((b) => [b.table, b.scanned])).toEqual([
				["events", 1],
				["events", 1],
				["events", 1],
				["events", 1],
				["events", 1],
			]);

			const second = capture(env);
			await runScrubEvents(second.context, {}, { sleep: async () => {} });
			expect(lines(second.out).at(-1)?.tables).toMatchObject([
				{ table: "events", scanned: 5, changed: 0 },
				{ table: "tool_calls", changed: 0 },
			]);

			const db = await openDatabase({ path: String(env.WARREN_DB_PATH), skipMigrations: true });
			try {
				const stored = db.raw
					.query<{ payload: string }, []>("SELECT payload_json AS payload FROM events ORDER BY id")
					.all()
					.map((row) => JSON.parse(row.payload) as unknown);
				expect(stored).toEqual([
					{ text: "pushed with [redacted]" },
					{ text: "env [redacted]" },
					{ headers: { authorization: "[redacted]" } },
					{ text: "clone [redacted]github.com/a/b" },
					{ text: "clean" },
				]);
			} finally {
				await db.close();
			}
		});
	});

	test("warns when the server's secret env values are missing", async () => {
		await withTempDb(async ({ WARREN_DB_PATH }) => {
			const { context, err } = capture({ WARREN_DB_PATH });
			const result = await runScrubEvents(context, { dryRun: true }, { sleep: async () => {} });
			expect(result.exitCode).toBe(0);
			expect(err.join("")).toContain("Export the server's environment first");
		});
	});

	test("refuses a SQLite path with no database instead of creating one", async () => {
		const dir = mkdtempSync(join(tmpdir(), "warren-scrub-missing-"));
		try {
			const path = join(dir, "warren.db");
			const { context, out, err } = capture({ WARREN_DATA_DIR: dir });
			const result = await runScrubEvents(context, { dryRun: true });
			expect(result.exitCode).toBe(1);
			expect(err.join("")).toContain(`no database at ${path}`);
			expect(out).toEqual([]);
			expect(existsSync(path)).toBe(false);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("rejects bad flags with the usage exit code before opening the database", async () => {
		const { context, err } = capture({});
		const open = async () => {
			throw new Error("must not open");
		};
		const result = await runScrubEvents(context, { table: "runs" }, { open });
		expect(result.exitCode).toBe(2);
		expect(err.join("")).toContain("--table must be one of events, tool_calls, all");
	});
});

describe("parseScrubEventsFlags", () => {
	test("applies the defaults", () => {
		expect(parseScrubEventsFlags({})).toEqual({
			dryRun: false,
			tables: ["events", "tool_calls"],
			afterId: undefined,
			batchSize: 200,
			pauseMs: 50,
		});
	});

	test("takes a resume point for a single table", () => {
		expect(parseScrubEventsFlags({ table: "events", afterId: "41" })).toMatchObject({
			tables: ["events"],
			afterId: 41,
		});
	});

	test("refuses a resume point across both tables", () => {
		expect(() => parseScrubEventsFlags({ afterId: "41" })).toThrow(
			"--after-id needs --table events or --table tool_calls",
		);
	});

	test("accepts the bounds and refuses counts outside them", () => {
		expect(parseScrubEventsFlags({ batchSize: "1", pauseMs: "0" })).toMatchObject({
			batchSize: 1,
			pauseMs: 0,
		});
		expect(parseScrubEventsFlags({ batchSize: "1000", pauseMs: "60000" })).toMatchObject({
			batchSize: 1000,
			pauseMs: 60_000,
		});
		expect(() => parseScrubEventsFlags({ batchSize: "0" })).toThrow(
			"--batch-size needs an integer from 1 to 1000",
		);
		expect(() => parseScrubEventsFlags({ batchSize: "1001" })).toThrow("--batch-size");
		expect(() => parseScrubEventsFlags({ pauseMs: "-1" })).toThrow("--pause-ms");
		expect(() => parseScrubEventsFlags({ pauseMs: "60001" })).toThrow("--pause-ms");
		expect(() => parseScrubEventsFlags({ afterId: "1e3", table: "events" })).toThrow("--after-id");
		expect(() => parseScrubEventsFlags({ afterId: "9007199254740992", table: "events" })).toThrow(
			"--after-id",
		);
	});
});
