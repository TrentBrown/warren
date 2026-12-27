#!/usr/bin/env bun
/**
 * Plugin marketplace generator (warren#32).
 *
 * The plugin source follows GateReeve's `plugin-src/` layout for an
 * additional plugin: harness manifests under `plugins/<id>/claude/` and
 * `plugins/<id>/codex/`, the shared skill tree under `plugins/<id>/shared/`,
 * and one marketplace catalog per harness under `catalogs/`. This script
 * assembles the tree GateReeve publishes on its `marketplace` branch, and
 * Warren commits it on `main` so a user adds the marketplace straight from
 * the repository:
 *
 *   .claude-plugin/marketplace.json      <- plugin-src/catalogs/claude/marketplace.json
 *   .agents/plugins/marketplace.json     <- plugin-src/catalogs/codex/marketplace.json
 *   plugins/claude/<id>/                 <- plugins/<id>/claude/ + plugins/<id>/shared/
 *   plugins/codex/<id>/                  <- plugins/<id>/codex/ + plugins/<id>/shared/
 *
 * Usage:
 *   bun run gen:plugins          # write the generated tree
 *   bun run gen:plugins:check    # exit 1 when the committed tree differs
 *
 * The check compares bytes and the executable bit, and reports files that
 * are missing, different or extra. It rides inside `bun run lint`, the same
 * way `gen:cli-ref:check` does.
 */

import {
	chmodSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

import { coordinatorWire } from "./coordinator-plugin-wire.ts";

const REPO_ROOT = resolve(import.meta.dir, "..");

/** The plugins this repository publishes, by directory name under `plugin-src/plugins/`. */
export const PLUGIN_IDS = ["warren-coordinator"] as const;

export interface HarnessLayout {
	/** Source subdirectory of each plugin and generated parent directory. */
	readonly name: "claude" | "codex";
	/** Repository-relative source catalog. */
	readonly catalogSource: string;
	/** Repository-relative generated catalog. */
	readonly catalogOutput: string;
}

export const HARNESSES: readonly HarnessLayout[] = [
	{
		name: "claude",
		catalogSource: "plugin-src/catalogs/claude/marketplace.json",
		catalogOutput: ".claude-plugin/marketplace.json",
	},
	{
		name: "codex",
		catalogSource: "plugin-src/catalogs/codex/marketplace.json",
		catalogOutput: ".agents/plugins/marketplace.json",
	},
];

/** One generated file: its bytes and whether it is executable. */
export interface PlannedFile {
	readonly content: Buffer;
	readonly executable: boolean;
}

/** Repository-relative output path -> planned file. */
export type Plan = Map<string, PlannedFile>;

function isExecutable(path: string): boolean {
	return (statSync(path).mode & 0o111) !== 0;
}

/** Every file below `dir`, as paths relative to `dir`, sorted. */
export function listFiles(dir: string): string[] {
	if (!existsSync(dir)) return [];
	const out: string[] = [];
	const walk = (current: string): void => {
		for (const entry of readdirSync(current, { withFileTypes: true })) {
			const abs = join(current, entry.name);
			if (entry.isDirectory()) walk(abs);
			else if (entry.isFile()) out.push(relative(dir, abs));
		}
	};
	walk(dir);
	return out.sort();
}

function addFile(plan: Plan, root: string, from: string, to: string): void {
	const abs = join(root, from);
	plan.set(to, { content: readFileSync(abs), executable: isExecutable(abs) });
}

/** The directories the generator owns, repository-relative. */
export function ownedDirectories(): string[] {
	return HARNESSES.flatMap((h) => PLUGIN_IDS.map((id) => `plugins/${h.name}/${id}`));
}

/** Add one plugin's files for one harness: its manifest tree, then the shared tree. */
function addPluginTree(plan: Plan, root: string, harness: HarnessLayout, id: string): void {
	const outDir = `plugins/${harness.name}/${id}`;
	for (const part of [harness.name, "shared"]) {
		const srcDir = `plugin-src/plugins/${id}/${part}`;
		const files = listFiles(join(root, srcDir));
		if (part === harness.name && files.length === 0) {
			throw new Error(`${srcDir} has no files; every plugin needs a ${harness.name} manifest`);
		}
		for (const file of files) {
			const to = `${outDir}/${file}`;
			if (plan.has(to)) throw new Error(`${to} comes from both ${harness.name}/ and shared/`);
			addFile(plan, root, `${srcDir}/${file}`, to);
		}
	}
}

/** Build the full plan of generated files from `plugin-src/` under `root`. */
export function planPlugins(root: string = REPO_ROOT): Plan {
	const plan: Plan = new Map();
	for (const harness of HARNESSES) {
		addFile(plan, root, harness.catalogSource, harness.catalogOutput);
		for (const id of PLUGIN_IDS) addPluginTree(plan, root, harness, id);
	}
	// The skill runs under Node outside the repository. Ship the wire values it validates
	// from the same source as the server, including in the shared tree used by fixtures.
	const scripts = "skills/coordinator/scripts";
	const source = `plugin-src/plugins/warren-coordinator/shared/${scripts}`;
	if (existsSync(join(root, source, "operator-reads.mjs"))) {
		const content = coordinatorWire();
		for (const dir of [source, ...ownedDirectories().map((dir) => `${dir}/${scripts}`)]) {
			plan.set(`${dir}/wire.mjs`, { content, executable: false });
		}
	}
	return plan;
}

/** Differences between the plan and the tree under `root`, one line each. */
export function diffPlan(plan: Plan, root: string = REPO_ROOT): string[] {
	const problems: string[] = [];
	for (const [path, want] of plan) {
		const abs = join(root, path);
		if (!existsSync(abs)) {
			problems.push(`${path}: missing`);
			continue;
		}
		if (!readFileSync(abs).equals(want.content)) problems.push(`${path}: content differs`);
		else if (isExecutable(abs) !== want.executable)
			problems.push(`${path}: executable bit differs`);
	}
	for (const dir of ownedDirectories()) {
		for (const file of listFiles(join(root, dir))) {
			const path = `${dir}/${file}`;
			if (!plan.has(path)) problems.push(`${path}: not generated from plugin-src/`);
		}
	}
	return problems;
}

/** Write the plan under `root`, replacing every directory the generator owns. */
export function writePlan(plan: Plan, root: string = REPO_ROOT): void {
	for (const dir of ownedDirectories()) rmSync(join(root, dir), { recursive: true, force: true });
	for (const [path, file] of plan) {
		const abs = join(root, path);
		mkdirSync(dirname(abs), { recursive: true });
		writeFileSync(abs, file.content);
		chmodSync(abs, file.executable ? 0o755 : 0o644);
	}
}

function main(argv: readonly string[]): number {
	const plan = planPlugins();
	if (argv.includes("--check")) {
		const problems = diffPlan(plan);
		if (problems.length === 0) {
			console.log(`plugins: generated tree is current (${plan.size} files).`);
			return 0;
		}
		console.error("plugins: the generated tree differs from plugin-src/:");
		for (const line of problems) console.error(`  ${line}`);
		console.error("Run `bun run gen:plugins` and commit the result.");
		return 1;
	}
	writePlan(plan);
	console.log(`plugins: wrote ${plan.size} files.`);
	return 0;
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
