#!/usr/bin/env bun
/**
 * Harness smoke test for the coordinator plugin (warren#32).
 *
 * For each harness on PATH (Claude Code `claude`, Codex `codex`), add this
 * checkout as a marketplace, install `warren-coordinator@warren`, and ask the
 * harness to list the plugin's skill:
 *
 *   - Claude Code: `claude plugin details warren-coordinator@warren` must
 *     list the skill `coordinator`;
 *   - Codex: `codex debug prompt-input` (the model-visible prompt) must list
 *     `warren-coordinator:coordinator`.
 *
 * Every harness runs under a throwaway HOME, CLAUDE_CONFIG_DIR, CODEX_HOME
 * and XDG directories, so the user's own configuration is never read or
 * changed. No login and no model call is needed.
 *
 * Usage:
 *   bun run smoke:coordinator-plugin                 # each harness found on PATH
 *   bun run smoke:coordinator-plugin --require-both  # a missing harness fails
 *
 * Output: one JSON line per harness, `{harness, status, step?, detail?}`,
 * where status is `pass`, `fail` or `skipped`. Exit 1 on any `fail`, and with
 * `--require-both` on any `skipped`.
 */

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dir, "..");
const PLUGIN_ID = "warren-coordinator@warren";

export type HarnessName = "claude" | "codex";

export interface SmokeResult {
	readonly harness: HarnessName;
	readonly status: "pass" | "fail" | "skipped";
	readonly step?: string;
	readonly detail?: string;
}

export interface RunOutput {
	readonly code: number;
	readonly out: string;
}

export interface SmokeDeps {
	/** The executable's path, or null when it is not on PATH. */
	which(command: string): string | null;
	run(argv: readonly string[], env: Record<string, string>, cwd: string): RunOutput;
}

interface Step {
	readonly name: string;
	readonly argv: readonly string[];
	/** When set, the step's output must match. */
	readonly expect?: RegExp;
}

/** The steps that install the plugin from `root` and prove its skill is listed. */
export function harnessSteps(harness: HarnessName, root: string): Step[] {
	if (harness === "claude") {
		return [
			{
				name: "marketplace add",
				argv: ["claude", "plugin", "marketplace", "add", root, "--scope", "user"],
			},
			{ name: "install", argv: ["claude", "plugin", "install", PLUGIN_ID, "--scope", "user"] },
			{
				name: "skill listed",
				argv: ["claude", "plugin", "details", PLUGIN_ID],
				expect: /Skills \(\d+\)\s+[^\n]*\bcoordinator\b/,
			},
		];
	}
	return [
		{ name: "marketplace add", argv: ["codex", "plugin", "marketplace", "add", root] },
		{ name: "install", argv: ["codex", "plugin", "add", PLUGIN_ID] },
		{
			name: "skill listed",
			argv: ["codex", "debug", "prompt-input"],
			expect: /- warren-coordinator:coordinator: /,
		},
	];
}

/** A throwaway home for one harness: every config and data path points inside `dir`. */
export function isolatedEnv(dir: string, base: NodeJS.ProcessEnv): Record<string, string> {
	const env: Record<string, string> = {};
	for (const key of ["PATH", "TMPDIR", "LANG", "TERM"]) {
		const value = base[key];
		if (value !== undefined) env[key] = value;
	}
	const paths = {
		HOME: "home",
		CLAUDE_CONFIG_DIR: "claude",
		CODEX_HOME: "codex",
		XDG_CONFIG_HOME: "xdg/config",
		XDG_DATA_HOME: "xdg/data",
		XDG_STATE_HOME: "xdg/state",
		XDG_CACHE_HOME: "xdg/cache",
	};
	for (const [key, rel] of Object.entries(paths)) {
		env[key] = join(dir, rel);
		mkdirSync(env[key], { recursive: true });
	}
	return env;
}

/** Run one harness's steps in its own throwaway home. */
export function smokeHarness(
	harness: HarnessName,
	root: string,
	deps: SmokeDeps,
	base: NodeJS.ProcessEnv = process.env,
): SmokeResult {
	if (deps.which(harness) === null)
		return { harness, status: "skipped", detail: `${harness} not on PATH` };
	const dir = mkdtempSync(join(tmpdir(), `smoke-${harness}-`));
	try {
		const env = isolatedEnv(dir, base);
		for (const step of harnessSteps(harness, root)) {
			const result = deps.run(step.argv, env, env.HOME ?? dir);
			if (result.code !== 0) {
				return { harness, status: "fail", step: step.name, detail: lastLines(result.out) };
			}
			if (step.expect && !step.expect.test(result.out)) {
				return {
					harness,
					status: "fail",
					step: step.name,
					detail: `output does not match ${step.expect}`,
				};
			}
		}
		return { harness, status: "pass" };
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

function lastLines(text: string): string {
	return text.trim().split("\n").slice(-3).join(" | ");
}

/** The exit code for a set of results. */
export function exitCode(results: readonly SmokeResult[], requireBoth: boolean): number {
	if (results.some((r) => r.status === "fail")) return 1;
	if (requireBoth && results.some((r) => r.status === "skipped")) return 1;
	return 0;
}

const realDeps: SmokeDeps = {
	which: (command) => Bun.which(command),
	run: (argv, env, cwd) => {
		const proc = Bun.spawnSync([...argv], { env, cwd, stdout: "pipe", stderr: "pipe" });
		return { code: proc.exitCode, out: `${proc.stdout.toString()}${proc.stderr.toString()}` };
	},
};

if (import.meta.main) {
	const requireBoth = process.argv.includes("--require-both");
	const results = (["claude", "codex"] as const).map((h) => smokeHarness(h, REPO_ROOT, realDeps));
	for (const result of results) console.log(JSON.stringify(result));
	process.exit(exitCode(results, requireBoth));
}
