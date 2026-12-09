#!/usr/bin/env bun
/**
 * Coordinator plugin guard (warren#32).
 *
 * Checks the `warren-coordinator` plugin (`plugin-src/` and the tree
 * `scripts/build-plugins.ts` generates from it):
 *
 *   - both marketplace catalogs and both harness manifests parse, and agree
 *     on the plugin's name, version and description;
 *   - each catalog entry resolves to its harness's generated plugin directory;
 *   - the skill's front matter names it `coordinator` and describes it;
 *   - the skill's helper scripts are executable;
 *   - every command line in fenced code of the skill and its user doc is
 *     true to the CLI: a `warren` line names a command path of the commander
 *     program (`buildProgram`), uses only flags that command or the program
 *     defines, and carries `--json`; a `dispatch.sh` line uses only
 *     `warren run` flags and no `--json` (the helper adds it); a
 *     `gatereeve warren status` line carries `--json`, and a
 *     `gatereeve warren dispatch` or `answer` line does not, because those
 *     commands refuse the flag;
 *   - every fenced line that names `warren` or `gatereeve` is one plain
 *     command (`coordinator-plugin-shell.ts`): no pipes, lists, redirections,
 *     substitutions or wrappers, so the check never has to parse shell.
 *
 * The test (`check-coordinator-plugin.test.ts`) runs it in `bun test`, so a
 * renamed CLI flag that the skill still teaches fails CI. Also runnable
 * directly: `bun run scripts/check-coordinator-plugin.ts`.
 */

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { type CliSurface, loadCliSurface } from "./coordinator-plugin-cli.ts";
import { checkPackages, SOURCE_SKILL } from "./coordinator-plugin-packages.ts";
import { classifyLine, stdinHeredoc } from "./coordinator-plugin-shell.ts";

export { type CliSurface, checkPackages, loadCliSurface };

const REPO_ROOT = resolve(import.meta.dir, "..");

/** Files whose fenced command lines are checked against the CLI. */
export const COMMAND_DOCS = [`${SOURCE_SKILL}/SKILL.md`, "docs/coordinator-skill.md"] as const;

/** One logical command line inside fenced code. */
export interface CommandLine {
	readonly file: string;
	readonly line: number;
	readonly text: string;
}

/** Logical lines inside fenced code blocks, with continuations joined. */
export function extractCommandLines(markdown: string, file: string): CommandLine[] {
	const out: CommandLine[] = [];
	const lines = markdown.split("\n");
	let inFence = false;
	let heredocEnd: string | null = null;
	let pending: { line: number; text: string } | null = null;
	lines.forEach((raw, index) => {
		if (/^\s*```/.test(raw)) {
			inFence = !inFence;
			pending = null;
			heredocEnd = null;
			return;
		}
		if (!inFence) return;
		// The body of a heredoc that feeds a warren or gatereeve command is
		// that command's stdin (a steer message), so it is skipped; any other
		// heredoc body (an interpreter script) is read like any other line.
		if (heredocEnd !== null) {
			if (raw.trim() === heredocEnd) heredocEnd = null;
			return;
		}
		const start = pending ?? { line: index + 1, text: "" };
		const joined = `${start.text}${raw.replace(/\\$/, "")}`;
		if (raw.endsWith("\\")) {
			pending = { line: start.line, text: `${joined} ` };
			return;
		}
		pending = null;
		out.push({ file, line: start.line, text: joined.replace(/\s+/g, " ").trim() });
		heredocEnd = stdinHeredoc(joined);
	});
	return out;
}

/** The longest command path the words name, or null. */
function resolveCommand(words: readonly string[], surface: CliSurface): string | null {
	let best: string | null = null;
	for (let i = 0; i < words.length; i++) {
		const word = words[i] ?? "";
		if (word.startsWith("-")) break;
		const path = words.slice(0, i + 1).join(" ");
		if (surface.commands.has(path)) best = path;
	}
	return best;
}

/** A word as the program receives it, without the quotes the shell removes. */
function unquote(word: string): string {
	return word.replace(/^["'](.*)["']$/, "$1");
}

/** The flags among the (unquoted) words: `--reason=x` is the flag `--reason`. */
function flagWords(words: readonly string[]): string[] {
	return words.filter((w) => /^--?[A-Za-z]/.test(w)).map((w) => w.split("=")[0] ?? w);
}

function checkWarren(where: string, args: string[], surface: CliSurface): string[] {
	const command = resolveCommand(args, surface);
	if (command === null) return [`${where}: unknown warren command "${args.join(" ")}"`];
	const known = surface.commands.get(command) ?? new Set<string>();
	const problems = flagWords(args)
		.filter((flag) => !known.has(flag) && !surface.globalFlags.has(flag))
		.map((flag) => `${where}: \`warren ${command}\` has no flag ${flag}`);
	if (!args.includes("--json")) problems.push(`${where}: \`warren ${command}\` without --json`);
	return problems;
}

function checkDispatchHelper(where: string, args: string[], surface: CliSurface): string[] {
	const known = surface.commands.get("run") ?? new Set<string>();
	const problems = flagWords(args)
		.filter((flag) => !known.has(flag) && !surface.globalFlags.has(flag))
		.map((flag) => `${where}: \`warren run\` has no flag ${flag} (dispatch.sh passes it on)`);
	if (args.includes("--json")) problems.push(`${where}: dispatch.sh adds --json itself`);
	return problems;
}

const GATEREEVE_NEEDS_JSON = new Set(["status"]);
const GATEREEVE_REFUSES_JSON = new Set(["dispatch", "answer"]);

function checkGatereeve(where: string, args: string[]): string[] {
	if (args[0] !== "warren") return [];
	const sub = args[1] ?? "";
	if (GATEREEVE_NEEDS_JSON.has(sub) && !args.includes("--json")) {
		return [`${where}: \`gatereeve warren ${sub}\` without --json`];
	}
	if (GATEREEVE_REFUSES_JSON.has(sub) && args.includes("--json")) {
		return [`${where}: \`gatereeve warren ${sub}\` refuses --json; it prints JSON lines itself`];
	}
	return [];
}

/** Problems with one command line, under the strict plain-command rule. */
export function checkCommandLine(entry: CommandLine, surface: CliSurface): string[] {
	const where = `${entry.file}:${entry.line}`;
	const line = classifyLine(entry.text);
	// The words the program receives: the shell removes quotes, so `"--json"`
	// is the flag `--json` for every check below.
	const args = "args" in line ? line.args.map(unquote) : [];
	switch (line.kind) {
		case "warren":
			return checkWarren(where, args, surface);
		case "gatereeve":
			return checkGatereeve(where, args);
		case "dispatch":
			return checkDispatchHelper(where, args, surface);
		case "refused":
			return [
				`${where}: not a plain command (${line.reason}); write one bare warren or gatereeve command`,
			];
		default:
			return [];
	}
}

/** Problems with every command line in {@link COMMAND_DOCS}. */
export function checkCommandDocs(root: string, surface: CliSurface): string[] {
	return COMMAND_DOCS.flatMap((file) => {
		const abs = join(root, file);
		if (!existsSync(abs)) return [`${file}: missing`];
		return extractCommandLines(readFileSync(abs, "utf8"), file).flatMap((entry) =>
			checkCommandLine(entry, surface),
		);
	});
}

/** Every problem the guard reports for the tree under `root`. */
export function checkCoordinatorPlugin(
	root: string = REPO_ROOT,
	surface = loadCliSurface(),
): string[] {
	return [...checkPackages(root), ...checkCommandDocs(root, surface)];
}

if (import.meta.main) {
	const problems = checkCoordinatorPlugin();
	if (problems.length > 0) {
		console.error("coordinator plugin check failed:");
		for (const line of problems) console.error(`  ${line}`);
		process.exit(1);
	}
	console.log("coordinator plugin check ok.");
}
