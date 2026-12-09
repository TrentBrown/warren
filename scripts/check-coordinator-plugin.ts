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
 *     commands refuse the flag.
 *
 * The test (`check-coordinator-plugin.test.ts`) runs it in `bun test`, so a
 * renamed CLI flag that the skill still teaches fails CI. Also runnable
 * directly: `bun run scripts/check-coordinator-plugin.ts`.
 */

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { type CliSurface, loadCliSurface } from "./coordinator-plugin-cli.ts";
import { checkPackages, SOURCE_SKILL } from "./coordinator-plugin-packages.ts";
import { commandMentions, isCommand, shellSegments } from "./coordinator-plugin-shell.ts";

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

/** Logical lines inside fenced code blocks, with continuations joined and heredoc bodies skipped. */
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
		heredocEnd = joined.match(/<<-?\s*['"]?(\w+)['"]?/)?.[1] ?? null;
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

/** Problems with one command line. */
export function checkCommandLine(entry: CommandLine, surface: CliSurface): string[] {
	const where = `${entry.file}:${entry.line}`;
	const segments = shellSegments(entry.text);
	const problems = segments.flatMap((words) => {
		const [head = "", ...args] = words;
		if (isCommand(head, "warren")) return checkWarren(where, args, surface);
		if (head.endsWith("/dispatch.sh")) return checkDispatchHelper(where, args, surface);
		if (isCommand(head, "gatereeve")) return checkGatereeve(where, args);
		return [];
	});
	// Fail closed: a command the parser could not attribute is reported, never passed.
	for (const name of ["warren", "gatereeve"]) {
		const checked = segments.filter((words) => isCommand(words[0] ?? "", name)).length;
		if (commandMentions(entry.text, name) > checked) {
			problems.push(
				`${where}: a \`${name}\` command the check cannot parse; write it as a plain command`,
			);
		}
	}
	return problems;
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
