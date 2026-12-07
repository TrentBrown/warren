import { describe, expect, test } from "bun:test";
import type { BootServerOptions, WarrenServerHandle } from "../../server/main/index.ts";
import type { CliContext } from "../output.ts";
import { runServe } from "./serve.ts";
import { runUp, type UpDeps } from "./up.ts";
import type { UpWizardDeps } from "./up-wizard.ts";

/** warren#22: `serve --json` and `up --json` keep stdout to v1 records. */

function capture(command: string, env: Record<string, string> = {}) {
	const out: string[] = [];
	const err: string[] = [];
	const context: CliContext = {
		env,
		stdio: { stdout: { write: (c) => out.push(c) }, stderr: { write: (c) => err.push(c) } },
		spawn: async () => ({ stdout: "", stderr: "", exitCode: 0 }),
		output: "json",
		command,
	};
	const records = () =>
		out
			.join("")
			.trimEnd()
			.split("\n")
			.filter(Boolean)
			.map((l) => JSON.parse(l) as Record<string, unknown>);
	return { context, records, err };
}

function handle(over: Partial<WarrenServerHandle> = {}): WarrenServerHandle {
	return {
		transport: { kind: "tcp", hostname: "127.0.0.1", port: 8080 },
		url: "http://127.0.0.1:8080",
		stop: async () => undefined,
		...over,
	};
}

function expectOnlyRecords(records: Array<Record<string, unknown>>, command: string): void {
	for (const r of records) expect(r).toMatchObject({ schema: "warren.cli/v1", command });
	expect(records.filter((r) => r.type === "result" || r.type === "error")).toHaveLength(1);
}

describe("runServe --json", () => {
	for (const level of [undefined, "", "silent"]) {
		test(`boots with WARREN_LOG_LEVEL=silent when it is ${JSON.stringify(level)}`, async () => {
			const env: Record<string, string> = level === undefined ? {} : { WARREN_LOG_LEVEL: level };
			const { context, records } = capture("serve", env);
			const seen: BootServerOptions[] = [];
			const res = await runServe(
				context,
				{
					boot: async (opts) => {
						seen.push(opts as BootServerOptions);
						return handle();
					},
					waitForShutdown: async () => undefined,
				},
				{},
			);
			expect(res.exitCode).toBe(0);
			expect(seen[0]?.env?.WARREN_LOG_LEVEL).toBe("silent");
			const all = records();
			expectOnlyRecords(all, "serve");
			expect(all.map((r) => [r.type, r.stage])).toEqual([
				["progress", "listening"],
				["result", undefined],
			]);
			expect(all[1]?.data).toEqual({ url: "http://127.0.0.1:8080" });
		});
	}

	test("refuses a non-silent WARREN_LOG_LEVEL with exit 2 before boot", async () => {
		const { context, records } = capture("serve", { WARREN_LOG_LEVEL: "info" });
		let booted = false;
		const res = await runServe(
			context,
			{
				boot: async () => {
					booted = true;
					return handle();
				},
				waitForShutdown: async () => undefined,
			},
			{},
		);
		expect(res.exitCode).toBe(2);
		expect(booted).toBe(false);
		expect(records()).toEqual([
			expect.objectContaining({
				type: "error",
				exitCode: 2,
				error: expect.objectContaining({ code: "usage_error" }),
			}),
		]);
	});

	test("leaves the log level alone outside json mode", async () => {
		const { context } = capture("serve", { WARREN_LOG_LEVEL: "info" });
		const seen: BootServerOptions[] = [];
		await runServe(
			{ ...context, output: "ndjson" },
			{
				boot: async (opts) => {
					seen.push(opts as BootServerOptions);
					return handle();
				},
				waitForShutdown: async () => undefined,
			},
			{},
		);
		expect(seen[0]?.env?.WARREN_LOG_LEVEL).toBe("info");
	});

	test("a boot failure ends with an exit-1 error record", async () => {
		const { context, records } = capture("serve");
		const res = await runServe(
			context,
			{
				boot: async () => {
					throw new Error("port in use");
				},
				waitForShutdown: async () => undefined,
			},
			{},
		);
		expect(res.exitCode).toBe(1);
		expect(records()).toEqual([
			expect.objectContaining({
				type: "error",
				exitCode: 1,
				error: expect.objectContaining({ message: "port in use" }),
			}),
		]);
	});
});

describe("runUp --json", () => {
	const wizard: UpWizardDeps = {
		homeDir: () => "/home/op",
		isInteractive: () => true,
		prompt: async () => {
			throw new Error("json mode must never prompt");
		},
		runCommand: async () => ({ stdout: "", exitCode: 1 }),
		hasBinary: () => false,
		fetchGitHubLogin: async () => undefined,
	};

	function deps(over: Partial<UpDeps> = {}): UpDeps {
		return {
			probe: {
				platform: "linux",
				hasBinary: (n) => n === "bwrap",
				dockerDaemonReachable: () => false,
			},
			homeDir: () => "/home/op",
			mkdir: () => undefined,
			saveConfig: () => "/home/op/.warren/client.json",
			wizard,
			processEnv: {},
			isTty: () => true,
			openBrowser: () => {
				throw new Error("json mode must not open a browser");
			},
			serveDeps: {
				boot: async () =>
					handle({ operatorToken: "tok", setupUrl: "http://127.0.0.1:8080/setup?c=1" }),
				waitForShutdown: async () => undefined,
			},
			...over,
		};
	}

	test("emits runtime, listening, logged-in and ui progress, then one result, without prompts or a browser", async () => {
		const { context, records } = capture("up");
		const res = await runUp(context, deps(), {});
		expect(res.exitCode).toBe(0);
		const all = records();
		expectOnlyRecords(all, "up");
		expect(all.map((r) => r.stage ?? r.type)).toEqual([
			"runtime",
			"listening",
			"logged-in",
			"ui",
			"result",
		]);
		expect(all[3]?.data).toEqual({ url: "http://127.0.0.1:8080/setup?c=1" });
	});

	test("reports the docker guidance as a result", async () => {
		const { context, records } = capture("up");
		const res = await runUp(
			context,
			deps({
				probe: { platform: "linux", hasBinary: () => false, dockerDaemonReachable: () => true },
			}),
			{},
		);
		expect(res.exitCode).toBe(0);
		const all = records();
		expect(all).toHaveLength(1);
		const guidance = all[0]?.data as { guidance: string };
		expect(guidance.guidance).toContain("docker compose up -d");
	});

	test("refuses a non-silent WARREN_LOG_LEVEL with an exit-2 error record", async () => {
		const { context, records } = capture("up", { WARREN_LOG_LEVEL: "debug" });
		const res = await runUp(context, deps(), {});
		expect(res.exitCode).toBe(2);
		const all = records();
		expectOnlyRecords(all, "up");
		expect(all.at(-1)).toMatchObject({ type: "error", exitCode: 2 });
	});
});
