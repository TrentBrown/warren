import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLI_JSON_SCHEMA } from "./json-contract.ts";
import { JSON_CONTRACT } from "./json-contract-table.ts";

/**
 * warren#22 conformance: every runnable command, run through the real entry
 * point with `--json`, prints only warren.cli/v1 records on stdout and ends
 * with exactly one terminal record (`result` or `error`) whose `exitCode`
 * (on an error) equals the process exit code. Each case uses an input that
 * finishes fast without a server: an unreachable base URL, a usage error, or
 * a local-only command. Success-path records are covered by the command
 * unit tests.
 */

const MAIN = join(import.meta.dir, "main.ts");
const UNREACHABLE = "http://127.0.0.1:1";

let home: string;

beforeAll(async () => {
	home = await mkdtemp(join(tmpdir(), "warren-json-conformance-"));
});

afterAll(async () => {
	await rm(home, { recursive: true, force: true });
});

interface Case {
	readonly command: string;
	readonly argv: readonly string[];
	readonly env?: Record<string, string>;
}

/** One case per runnable command; the argv puts `--json` in varied places. */
const CASES: readonly Case[] = [
	{ command: "add-project", argv: ["add-project", "https://github.com/a/b", "--json"] },
	{ command: "run", argv: ["--json", "run", "agent", "prj_1", "-p", "x"] },
	{ command: "init", argv: ["init", "--project", "p", "--cwd", ".", "--json"] },
	{
		command: "config migrate",
		argv: ["config", "migrate", "--project", "p", "--cwd", ".", "--json"],
	},
	{ command: "doctor", argv: ["doctor", "--json"] },
	{ command: "doctor k8s", argv: ["doctor", "k8s", "--json"] },
	{ command: "doctor relay", argv: ["doctor", "relay", "--json"] },
	{
		command: "db migrate-to-postgres",
		argv: [
			"db",
			"migrate-to-postgres",
			"--from",
			"postgres://a/b",
			"--to",
			"postgres://c/d",
			"--json",
		],
	},
	{ command: "db scrub-events", argv: ["db", "scrub-events", "--batch-size", "0", "--json"] },
	{ command: "plan run", argv: ["plan", "run", "--project", "p", "--agent", "a", "--json"] },
	{ command: "plan cancel", argv: ["plan", "cancel", "plnr_1", "--json"] },
	{ command: "plan status", argv: ["plan", "status", "plnr_1", "--output", "json"] },
	{ command: "plan list", argv: ["plan", "list", "--json"] },
	{ command: "projects", argv: ["projects", "--json"] },
	{ command: "show", argv: ["show", "run_1", "--json"] },
	{ command: "wait", argv: ["wait", "run_1", "--json"] },
	{ command: "tail", argv: ["tail", "run_1", "--json", "--after", "3:7"] },
	{ command: "cancel", argv: ["cancel", "run_1", "--json"] },
	{ command: "coordinator start", argv: ["coordinator", "start", "--json"] },
	{ command: "coordinator show", argv: ["--json", "coordinator", "show", "crd_000000000000"] },
	{ command: "coordinator list", argv: ["coordinator", "list", "--json", "--limit", "5"] },
	{ command: "questions", argv: ["questions", "--json"] },
	{ command: "questions list", argv: ["questions", "list", "--state", "open", "--json"] },
	{ command: "questions show", argv: ["questions", "show", "qst_000000000000", "--json"] },
	{
		command: "questions answer",
		argv: ["questions", "answer", "qst_000000000000", "--option", "yes", "--json"],
	},
	{ command: "runs", argv: ["runs", "--parent", "crd_000000000000", "--json"] },
	{ command: "steer", argv: ["steer", "run_000000000000", "nudge", "--json"] },
	{ command: "steers", argv: ["--json", "steers", "run_000000000000"] },
	{ command: "login", argv: ["login", "--url", UNREACHABLE, "--token", "t", "--json"] },
	{ command: "prime", argv: ["prime", "--json"] },
	{ command: "serve", argv: ["serve", "--json"], env: { WARREN_LOG_LEVEL: "debug" } },
	{ command: "up", argv: ["up", "--json", "--no-open"], env: { WARREN_LOG_LEVEL: "debug" } },
];

interface Outcome {
	readonly exitCode: number;
	readonly records: Array<Record<string, unknown>>;
}

async function runCli(argv: readonly string[], env: Record<string, string> = {}): Promise<Outcome> {
	const proc = Bun.spawn(["bun", MAIN, ...argv], {
		cwd: home,
		env: {
			PATH: process.env.PATH ?? "",
			HOME: home,
			WARREN_BASE_URL: UNREACHABLE,
			WARREN_CLIENT_CONFIG: join(home, "client.json"),
			WARREN_DATA_DIR: join(home, "data"),
			...env,
		},
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, exitCode] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
	const records = stdout
		.split("\n")
		.filter((line) => line.length > 0)
		.map((line) => JSON.parse(line) as Record<string, unknown>);
	return { exitCode, records };
}

function expectConforming(outcome: Outcome, command: string): void {
	expect(outcome.records.length).toBeGreaterThan(0);
	for (const record of outcome.records) {
		expect(record.schema).toBe(CLI_JSON_SCHEMA);
		expect(["result", "error", "event", "progress"]).toContain(record.type as string);
		expect(record.command).toBe(command);
	}
	const terminal = outcome.records.filter((r) => r.type === "result" || r.type === "error");
	expect(terminal).toHaveLength(1);
	const last = outcome.records[outcome.records.length - 1];
	expect(last).toBe(terminal[0]);
	if (last?.type === "error") {
		expect(last.exitCode).toBe(outcome.exitCode);
		const error = last.error as { code?: unknown; message?: unknown };
		expect(typeof error.code).toBe("string");
		expect(typeof error.message).toBe("string");
	}
}

describe("warren --json conformance (warren#22)", () => {
	test("covers every runnable command in JSON_CONTRACT", () => {
		expect(CASES.map((c) => c.command).sort()).toEqual(JSON_CONTRACT.map((e) => e.command).sort());
	});

	for (const c of CASES) {
		test(`${c.command} prints only v1 records ending with one terminal record`, async () => {
			expectConforming(await runCli(c.argv, c.env), c.command);
		}, 20_000);
	}

	test("a commander parse error prints an exit-2 error record", async () => {
		const outcome = await runCli(["show", "--json"]);
		expect(outcome.exitCode).toBe(2);
		expectConforming(outcome, "show");
		expect(outcome.records[0]).toMatchObject({ error: { code: "usage_error" } });
	}, 20_000);

	test("tail's program-level usage errors carry the --after cursor", async () => {
		for (const argv of [
			["tail", "run_1", "--json", "--after", "3:7", "--no-folow"],
			["tail", "run_1", "--json", "--output", "pretty", "--after", "3:7"],
		]) {
			const outcome = await runCli(argv);
			expect(outcome.exitCode).toBe(2);
			expect(outcome.records).toEqual([
				expect.objectContaining({ type: "error", exitCode: 2, cursor: "0~7" }),
			]);
		}
	}, 20_000);

	test("runs usage errors print one exit-2 error record before any request", async () => {
		const outcome = await runCli(["runs", "--changed-since", "c1.x", "--json"]);
		expect(outcome.exitCode).toBe(2);
		expectConforming(outcome, "runs");
		expect(outcome.records[0]).toMatchObject({
			error: { code: "usage_error", message: "--changed-since requires --parent" },
		});
	}, 20_000);

	test("--json with an explicit non-json --output exits 2 with an error record", async () => {
		for (const argv of [
			["--json", "--output", "pretty", "prime"],
			["plan", "list", "--json", "--output", "ndjson"],
		]) {
			const outcome = await runCli(argv);
			expect(outcome.exitCode).toBe(2);
			expect(outcome.records).toEqual([
				expect.objectContaining({
					type: "error",
					exitCode: 2,
					error: expect.objectContaining({ code: "usage_error" }),
				}),
			]);
		}
	}, 20_000);

	test("without --json the default output is not a v1 record", async () => {
		const outcome = await runCli(["prime"]);
		expect(outcome.exitCode).toBe(0);
		expect(outcome.records[0]?.command).toBe("prime");
		expect(outcome.records[0]?.schema).toBeUndefined();
	}, 20_000);
});
