/**
 * `warren wait` flag misuse through the registered program (warren#27): each
 * case exits 2 with one `warren.cli/v1` usage error record. The base URL does
 * not resolve, so a request would end in exit 3 (unreachable), not 2.
 */

import { afterEach, describe, expect, test } from "bun:test";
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
