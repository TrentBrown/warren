import { describe, expect, test } from "bun:test";
import { WarrenClientError, WarrenUnreachableError } from "../client/errors.ts";
import { ValidationError } from "../core/errors.ts";
import { CLI_JSON_SCHEMA, errorBody } from "./json-contract.ts";
import {
	contractEntry,
	contractLine,
	JSON_CONTRACT,
	JSON_CONTRACT_RULES,
} from "./json-contract-table.ts";
import { buildProgram } from "./main.ts";
import type { CliContext } from "./output.ts";
import { collectCommandReference } from "./reference.ts";

function runnableCommands(): string[] {
	const context: CliContext = {
		env: {},
		stdio: { stdout: { write: () => undefined }, stderr: { write: () => undefined } },
		spawn: async () => ({ stdout: "", stderr: "", exitCode: 0 }),
	};
	return collectCommandReference(buildProgram(context))
		.filter((entry) => !entry.isGroup)
		.map((entry) => entry.name);
}

describe("JSON_CONTRACT (warren#22)", () => {
	test("has an entry for every runnable command and no orphan entries", () => {
		const commands = runnableCommands();
		const missing = commands.filter((name) => contractEntry(name) === undefined);
		const orphans = JSON_CONTRACT.map((e) => e.command).filter((name) => !commands.includes(name));
		expect(missing).toEqual([]);
		expect(orphans).toEqual([]);
		expect(new Set(JSON_CONTRACT.map((e) => e.command)).size).toBe(JSON_CONTRACT.length);
	});

	test("marks the streaming commands", () => {
		const streaming = JSON_CONTRACT.filter((e) => e.kind === "streaming").map((e) => e.command);
		expect(streaming.sort()).toEqual(["db scrub-events", "plan run", "run", "serve", "tail", "up"]);
		for (const e of JSON_CONTRACT) {
			if (e.kind === "one-shot") expect(e.progress).toEqual([]);
		}
	});

	test("states the rules the reference row promises", () => {
		expect(CLI_JSON_SCHEMA).toBe("warren.cli/v1");
		for (const phrase of [
			"`result`",
			"`error`",
			"`event`",
			"`progress`",
			"exactly 1",
			"exit codes are unchanged",
			"`usage_error`",
			"`command_failed`",
		]) {
			expect(JSON_CONTRACT_RULES).toContain(phrase);
		}
	});

	test("renders a --json line naming records and result data", () => {
		const tail = contractEntry("tail");
		if (tail === undefined) throw new Error("tail entry missing");
		const line = contractLine(tail);
		expect(line).toStartWith(
			"**`--json`:** `event` records with `cursor`, then one `result` record",
		);
		expect(line).toContain("--after");
		expect(line).toContain("17 or more newer events");
		const show = contractEntry("show");
		expect(show !== undefined && contractLine(show)).toStartWith(
			"**`--json`:** one `result` record",
		);
	});
});

describe("errorBody", () => {
	test("keeps the error's own code and hint", () => {
		expect(
			errorBody(new WarrenClientError(404, "not_found", "no run", "check the id"), false),
		).toEqual({
			code: "not_found",
			message: "no run",
			hint: "check the id",
		});
		expect(errorBody(new WarrenUnreachableError("down"), false).code).toBe("warren_unreachable");
		expect(errorBody(new ValidationError("bad"), true).code).toBe("validation_error");
	});

	test("falls back to usage_error or command_failed", () => {
		expect(errorBody(new Error("x"), true).code).toBe("usage_error");
		expect(errorBody(new Error("x"), false).code).toBe("command_failed");
		expect(errorBody("plain", false)).toEqual({ code: "command_failed", message: "plain" });
		const commander = Object.assign(new Error("unknown option"), {
			code: "commander.unknownOption",
		});
		expect(errorBody(commander, true).code).toBe("usage_error");
	});
});
