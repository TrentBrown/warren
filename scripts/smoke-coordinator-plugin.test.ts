import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	exitCode,
	harnessSteps,
	isolatedEnv,
	type RunOutput,
	type SmokeDeps,
	smokeHarness,
} from "./smoke-coordinator-plugin.ts";

const CLAUDE_DETAILS = "Warren Coordinator (warren-coordinator) 0.1.0\n  Skills (1)  coordinator\n";
const CODEX_PROMPT =
	'"text": "<skills_instructions>\\n- warren-coordinator:coordinator: Run Warren"';

function deps(onPath: string[], outputs: (argv: readonly string[]) => RunOutput) {
	const calls: { argv: readonly string[]; env: Record<string, string> }[] = [];
	const value: SmokeDeps = {
		which: (command) => (onPath.includes(command) ? `/bin/${command}` : null),
		run: (argv, env) => {
			calls.push({ argv, env });
			return outputs(argv);
		},
	};
	return { value, calls };
}

const ok = (argv: readonly string[]): RunOutput => {
	if (argv.includes("details")) return { code: 0, out: CLAUDE_DETAILS };
	if (argv.includes("prompt-input")) return { code: 0, out: CODEX_PROMPT };
	return { code: 0, out: "ok" };
};

describe("smokeHarness", () => {
	test("passes when each step succeeds and the skill is listed", () => {
		for (const harness of ["claude", "codex"] as const) {
			const d = deps([harness], ok);
			expect(smokeHarness(harness, "/repo", d.value, {})).toEqual({ harness, status: "pass" });
			expect(d.calls).toHaveLength(3);
		}
	});

	test("skips a harness that is not on PATH and runs nothing", () => {
		const d = deps([], ok);
		expect(smokeHarness("codex", "/repo", d.value, {})).toEqual({
			harness: "codex",
			status: "skipped",
			detail: "codex not on PATH",
		});
		expect(d.calls).toHaveLength(0);
	});

	test("fails at the step that exits non-zero", () => {
		const d = deps(["claude"], (argv) =>
			argv.includes("install") ? { code: 1, out: "boom" } : ok(argv),
		);
		expect(smokeHarness("claude", "/repo", d.value, {})).toEqual({
			harness: "claude",
			status: "fail",
			step: "install",
			detail: "boom",
		});
	});

	test("fails when the skill is not listed", () => {
		const d = deps(["codex"], (argv) =>
			argv.includes("prompt-input") ? { code: 0, out: "{}" } : ok(argv),
		);
		expect(smokeHarness("codex", "/repo", d.value, {})).toMatchObject({
			status: "fail",
			step: "skill listed",
		});
	});

	test("runs every step in a throwaway home and removes it", () => {
		const d = deps(["claude"], ok);
		smokeHarness("claude", "/repo", d.value, { PATH: "/usr/bin", HOME: "/Users/me" });
		const env = d.calls[0]?.env ?? {};
		expect(env.PATH).toBe("/usr/bin");
		expect(env.HOME).not.toBe("/Users/me");
		expect(env.CLAUDE_CONFIG_DIR?.startsWith(env.HOME?.replace(/\/home$/, "") ?? "?")).toBe(true);
		expect(existsSync(env.HOME ?? "/nonexistent")).toBe(false);
	});
});

describe("harnessSteps", () => {
	test("installs from the given checkout", () => {
		expect(harnessSteps("claude", "/repo")[0]?.argv).toContain("/repo");
		expect(harnessSteps("codex", "/repo")[0]?.argv).toContain("/repo");
	});
});

describe("isolatedEnv", () => {
	test("keeps PATH and points every home inside the directory", () => {
		const dir = mkdtempSync(join(tmpdir(), "smoke-env-test-"));
		try {
			const env = isolatedEnv(dir, { PATH: "/p", SECRET: "x" });
			expect(env.PATH).toBe("/p");
			expect(env.SECRET).toBeUndefined();
			for (const key of ["HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_CONFIG_HOME"]) {
				expect(env[key]?.startsWith(dir)).toBe(true);
				expect(existsSync(env[key] ?? "/nonexistent")).toBe(true);
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("exitCode", () => {
	const pass = { harness: "claude", status: "pass" } as const;
	const skip = { harness: "codex", status: "skipped" } as const;
	const fail = { harness: "codex", status: "fail" } as const;

	test("is 0 when every harness found passes", () => {
		expect(exitCode([pass, skip], false)).toBe(0);
	});

	test("is 1 for a skipped harness with --require-both", () => {
		expect(exitCode([pass, skip], true)).toBe(1);
	});

	test("is 1 for a failure", () => {
		expect(exitCode([pass, fail], false)).toBe(1);
	});
});
