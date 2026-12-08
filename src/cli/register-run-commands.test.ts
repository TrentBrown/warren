/**
 * `warren wait` through the registered program (warren#27): `--timeout`
 * durations reach the SDK in milliseconds, and each flag misuse exits 2 with
 * one `warren.cli/v1` usage error record. The base URL does not resolve, so a
 * request would end in exit 3 (unreachable), not 2.
 */

import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { type RunRow, WarrenClient } from "../client/index.ts";
import { buildProgram } from "./main.ts";
import type { CliContext } from "./output.ts";

afterEach(() => {
	process.exitCode = 0;
});

describe("warren wait misuse", () => {
	const cases: [string, string[]][] = [
		["a run id and --parent", ["run_1", "--parent", "crd_aaaaaaaaaaaa"]],
		["neither a run id nor --parent", []],
		["--changed-since without --parent", ["run_1", "--changed-since", "c1.x"]],
		["--summary with --parent", ["--parent", "crd_aaaaaaaaaaaa", "--summary"]],
		["a zero --timeout", ["--parent", "crd_aaaaaaaaaaaa", "--timeout", "0"]],
		["a --timeout above 24h with --parent", ["--parent", "crd_aaaaaaaaaaaa", "--timeout", "25h"]],
	];
	for (const [name, args] of cases) {
		test(`${name} exits 2 with one error record and no request`, async () => {
			const out: string[] = [];
			const context: CliContext = {
				env: { WARREN_BASE_URL: "https://w.invalid" },
				stdio: { stdout: { write: (c) => out.push(c) }, stderr: { write: () => undefined } },
				spawn: async () => ({ stdout: "", stderr: "", exitCode: 0 }),
			};
			const program = buildProgram(context);
			program.exitOverride();
			await program.parseAsync(["node", "warren", "wait", ...args, "--json"]);
			expect(process.exitCode).toBe(2);
			const records = out
				.join("")
				.trim()
				.split("\n")
				.map((line) => JSON.parse(line));
			expect(records).toHaveLength(1);
			expect(records[0]).toMatchObject({
				schema: "warren.cli/v1",
				type: "error",
				command: "wait",
				exitCode: 2,
				error: { code: "usage_error" },
			});
		});
	}
});

describe("warren wait --timeout through the program", () => {
	test("wait <run-id> --timeout 2m passes 120000 ms to waitForRun", async () => {
		const probe = spyOn(WarrenClient.prototype, "probe").mockResolvedValue(undefined as never);
		const wait = spyOn(WarrenClient.prototype, "waitForRun").mockResolvedValue({
			id: "run_1",
			state: "succeeded",
		} as RunRow);
		try {
			const context: CliContext = {
				env: { WARREN_BASE_URL: "https://w.invalid" },
				stdio: { stdout: { write: () => undefined }, stderr: { write: () => undefined } },
				spawn: async () => ({ stdout: "", stderr: "", exitCode: 0 }),
			};
			const program = buildProgram(context);
			program.exitOverride();
			await program.parseAsync(["node", "warren", "wait", "run_1", "--timeout", "2m", "--json"]);
			expect(wait).toHaveBeenCalledTimes(1);
			expect(wait.mock.calls[0]).toEqual(["run_1", { timeoutMs: 120_000 }]);
		} finally {
			probe.mockRestore();
			wait.mockRestore();
		}
	});
});
