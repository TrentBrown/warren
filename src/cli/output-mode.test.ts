import { describe, expect, test } from "bun:test";
import { CommanderError } from "commander";
import { WarrenClientError } from "../client/errors.ts";
import { buildProgram } from "./main.ts";
import { type CliContext, commandFailure, EXIT_AUTH_REJECTED } from "./output.ts";
import { resolveOutputMode } from "./output-mode.ts";
import { argvWantsJson, commandPathFromArgv, reportProgramFailure } from "./program-failure.ts";

function sink(): { write: (c: string) => void; chunks: string[] } {
	const chunks: string[] = [];
	return { write: (c) => chunks.push(c), chunks };
}

function stubContext(): CliContext {
	return {
		env: {},
		stdio: { stdout: { write: () => undefined }, stderr: { write: () => undefined } },
		spawn: async () => ({ stdout: "", stderr: "", exitCode: 0 }),
	};
}

describe("resolveOutputMode", () => {
	test("treats --json as --output json and keeps the ndjson default", () => {
		expect(resolveOutputMode({})).toBe("ndjson");
		expect(resolveOutputMode({ json: true })).toBe("json");
		expect(resolveOutputMode({ json: true, output: "json" })).toBe("json");
		expect(resolveOutputMode({ output: "pretty" })).toBe("pretty");
	});

	test("rejects --json with a non-json --output and an unknown mode", () => {
		expect(resolveOutputMode({ json: true, output: "pretty" })).toBeNull();
		expect(resolveOutputMode({ json: true, output: "ndjson" })).toBeNull();
		expect(resolveOutputMode({ output: "yaml" })).toBeNull();
	});
});

describe("argvWantsJson", () => {
	test("finds --json and --output json anywhere before --", () => {
		expect(argvWantsJson(["show", "x", "--json"])).toBe(true);
		expect(argvWantsJson(["--output", "json", "show"])).toBe(true);
		expect(argvWantsJson(["--output=json"])).toBe(true);
		expect(argvWantsJson(["show", "x"])).toBe(false);
		expect(argvWantsJson(["run", "--", "--json"])).toBe(false);
	});
});

describe("commandPathFromArgv", () => {
	test("names the deepest command the argv reaches", () => {
		const program = buildProgram(stubContext());
		expect(commandPathFromArgv(program, ["plan", "status", "x", "--json"])).toBe("plan status");
		expect(commandPathFromArgv(program, ["--json", "show"])).toBe("show");
		expect(commandPathFromArgv(program, ["--json"])).toBe("warren");
	});
});

describe("reportProgramFailure", () => {
	const program = buildProgram(stubContext());

	test("writes an exit-2 usage record for a commander parse failure in json mode", () => {
		const out = sink();
		const err = new CommanderError(
			1,
			"commander.missingArgument",
			"error: missing required argument 'run-id'",
		);
		reportProgramFailure(program, { stdout: out, stderr: sink() }, ["show", "--json"], err);
		expect(JSON.parse(out.chunks.join(""))).toEqual({
			schema: "warren.cli/v1",
			type: "error",
			command: "show",
			exitCode: 2,
			error: { code: "usage_error", message: "missing required argument 'run-id'" },
		});
	});

	test("writes an exit-1 record for an unexpected throw in json mode", () => {
		const out = sink();
		reportProgramFailure(
			program,
			{ stdout: out, stderr: sink() },
			["db", "migrate-to-postgres", "--json"],
			new Error("disk full"),
		);
		expect(JSON.parse(out.chunks.join(""))).toMatchObject({
			command: "db migrate-to-postgres",
			exitCode: 1,
			error: { code: "command_failed", message: "disk full" },
		});
	});

	test("gives tail's program-level error records the --after cursor, else null", () => {
		const out = sink();
		const typo = new CommanderError(
			1,
			"commander.unknownOption",
			"error: unknown option '--no-folow'",
		);
		reportProgramFailure(
			program,
			{ stdout: out, stderr: sink() },
			["tail", "run_1", "--json", "--after", "3:7", "--no-folow"],
			typo,
		);
		reportProgramFailure(
			program,
			{ stdout: out, stderr: sink() },
			["tail", "run_1", "--json", "--after=x"],
			new Error("boom"),
		);
		reportProgramFailure(
			program,
			{ stdout: out, stderr: sink() },
			["show", "run_1", "--json", "--bogus"],
			typo,
		);
		const records = out.chunks.map((c) => JSON.parse(c));
		expect(records[0]).toMatchObject({ command: "tail", exitCode: 2, cursor: "0~7" });
		expect(records[1]).toMatchObject({ command: "tail", exitCode: 1, cursor: null });
		expect(records[2]).not.toHaveProperty("cursor");
	});

	test("writes nothing outside json mode or for --help", () => {
		const out = sink();
		reportProgramFailure(program, { stdout: out, stderr: sink() }, ["show"], new Error("x"));
		const help = new CommanderError(0, "commander.helpDisplayed", "(outputHelp)");
		reportProgramFailure(program, { stdout: out, stderr: sink() }, ["--help", "--json"], help);
		expect(out.chunks).toEqual([]);
	});
});

describe("commandFailure in json mode", () => {
	test("reports a rejected token as exit 4 with the slot hint on the record", () => {
		const out = sink();
		const context: CliContext = {
			...stubContext(),
			stdio: { stdout: out, stderr: sink() },
			output: "json",
			command: "show",
			tokenSource: "flag",
		};
		const res = commandFailure(context, new WarrenClientError(401, "unauthorized", "bad token"));
		expect(res.exitCode).toBe(EXIT_AUTH_REJECTED);
		const record = JSON.parse(out.chunks.join(""));
		expect(record).toMatchObject({ type: "error", exitCode: 4, error: { code: "unauthorized" } });
		expect(record.error.hint).toContain("--token");
	});
});
