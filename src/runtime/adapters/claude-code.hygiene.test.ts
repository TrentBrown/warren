/**
 * Workspace hygiene against a real git checkout
 * (docs/design/governed-delivery.md). claude-code's runtime credential and
 * generated settings live in the run's private HOME, so the application
 * source tree stays clean. The exact credential exclude is a second guard
 * that keeps a stray copy out of `git add -A`. Synthetic credentials only.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installWorkspaceExcludes, workspaceCommitExcludes } from "../../workspace/git/exclude.ts";
import { createClaudeCodeAdapter } from "./claude-code.ts";

const MARKER = "synthetic-hygiene-marker-7f3a";
const GIT_ENV = {
	GIT_AUTHOR_NAME: "t",
	GIT_AUTHOR_EMAIL: "t@example.invalid",
	GIT_COMMITTER_NAME: "t",
	GIT_COMMITTER_EMAIL: "t@example.invalid",
	GIT_CONFIG_NOSYSTEM: "1",
	GIT_CONFIG_GLOBAL: "/dev/null",
};

function git(cwd: string, args: string[]): string {
	const p = Bun.spawnSync(["git", ...args], { cwd, env: { ...process.env, ...GIT_ENV } });
	if (p.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${p.stderr.toString()}`);
	return p.stdout.toString();
}

/** Every regular file under `root` (skipping `.git`) whose bytes contain `needle`. */
function filesContaining(root: string, needle: string): string[] {
	const hits: string[] = [];
	const walk = (dir: string) => {
		for (const name of readdirSync(dir)) {
			if (name === ".git") continue;
			const path = join(dir, name);
			if (statSync(path).isDirectory()) walk(path);
			else if (readFileSync(path, "utf8").includes(needle)) hits.push(path);
		}
	};
	walk(root);
	return hits;
}

let root: string;
let workspace: string;
let home: string;
const adapter = createClaudeCodeAdapter(async (h) => {
	writeFileSync(join(h, ".claude", ".credentials.json"), `{"token":"${MARKER}"}`);
});

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "warren-hygiene-"));
	workspace = join(root, "workspace");
	home = join(root, "home");
	mkdirSync(workspace);
	mkdirSync(home);
	git(workspace, ["init", "-q", "-b", "main"]);
	// A project that tracks its own `.claude/` files, as warren itself does.
	mkdirSync(join(workspace, ".claude"));
	writeFileSync(join(workspace, ".claude", "settings.json"), '{"project":true}\n');
	writeFileSync(join(workspace, "app.ts"), "export {};\n");
	git(workspace, ["add", "-A"]);
	git(workspace, ["commit", "-q", "-m", "init"]);
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

describe("claude-code workspace hygiene", () => {
	test("prepare leaves the application source tree clean and credential-free", async () => {
		await adapter.prepareWorkspace?.({ runId: "run_h", workspacePath: workspace, homePath: home });
		expect(git(workspace, ["status", "--porcelain", "--untracked-files=all"])).toBe("");
		expect(filesContaining(workspace, MARKER)).toEqual([]);
		expect(readFileSync(join(home, ".claude", ".credentials.json"), "utf8")).toContain(MARKER);
		expect(readFileSync(join(workspace, ".claude", "settings.json"), "utf8")).toBe(
			'{"project":true}\n',
		);
	});

	test("the exact credential exclude keeps a stray copy out of git add -A", async () => {
		expect(workspaceCommitExcludes()).toContain(".claude/.credentials.json");
		await installWorkspaceExcludes({ workspacePath: workspace, kind: "clone" });
		writeFileSync(join(workspace, ".claude", ".credentials.json"), `{"token":"${MARKER}"}`);
		writeFileSync(join(workspace, ".claude", "agents.md"), "real work\n");
		git(workspace, ["add", "-A"]);
		const staged = git(workspace, ["diff", "--cached", "--name-only"]).trim().split("\n");
		expect(staged).toEqual([".claude/agents.md"]);
	});
});
