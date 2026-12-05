import { describe, expect, test } from "bun:test";
import { claudeCodeAdapter } from "./claude-code.ts";
import type { AdapterSpawnContext, AgentFrontmatter } from "./types.ts";

/** warren#7: the resolved per-run model reaches `claude --model`. */
function argvFor(frontmatter?: AgentFrontmatter): readonly string[] {
	const ctx: AdapterSpawnContext = {
		runId: "run_1",
		prompt: "p",
		pendingMessages: [],
		workspacePath: "/ws",
		...(frontmatter !== undefined ? { frontmatter } : {}),
	};
	return claudeCodeAdapter.buildSpawnCommand?.(ctx).argv ?? [];
}

describe("claudeCodeAdapter --model (warren#7)", () => {
	test("passes a set model, trimmed", () => {
		const argv = argvFor({ model: "  claude-opus-5-5 " });
		expect(argv.slice(-2)).toEqual(["--model", "claude-opus-5-5"]);
	});

	test("omits --model for a blank model", () => {
		expect(argvFor({ model: "   " })).not.toContain("--model");
	});

	test("omits --model when no model or no frontmatter is set", () => {
		expect(argvFor({})).not.toContain("--model");
		expect(argvFor()).not.toContain("--model");
	});
});
