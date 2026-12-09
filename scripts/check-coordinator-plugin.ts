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

import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { buildProgram } from "../src/cli/main.ts";
import type { CliContext } from "../src/cli/output.ts";
import { collectCommandReference, collectGlobalOptions } from "../src/cli/reference.ts";

const REPO_ROOT = resolve(import.meta.dir, "..");
const PLUGIN = "warren-coordinator";
const SKILL_NAME = "coordinator";
const SOURCE_SKILL = `plugin-src/plugins/${PLUGIN}/shared/skills/${SKILL_NAME}`;

/** Files whose fenced command lines are checked against the CLI. */
export const COMMAND_DOCS = [`${SOURCE_SKILL}/SKILL.md`, "docs/coordinator-skill.md"] as const;

/** The CLI surface a command line is checked against. */
export interface CliSurface {
	/** Command path ("coordinator start") -> its long and short flags. */
	readonly commands: ReadonlyMap<string, ReadonlySet<string>>;
	/** Flags the program itself defines (`--json`, `--output`, ...). */
	readonly globalFlags: ReadonlySet<string>;
}

/** One logical command line inside fenced code. */
export interface CommandLine {
	readonly file: string;
	readonly line: number;
	readonly text: string;
}

function stubContext(): CliContext {
	return {
		env: {},
		stdio: { stdout: { write: () => undefined }, stderr: { write: () => undefined } },
		spawn: async () => ({ stdout: "", stderr: "", exitCode: 0 }),
	};
}

/** The flags an option declares, as written: a `--no-x` option accepts only `--no-x`. */
function flagsOf(flags: string): string[] {
	return flags.split(/[ ,|]+/).filter((part) => part.startsWith("-"));
}

/** Read the live commander program into a {@link CliSurface}. */
export function loadCliSurface(): CliSurface {
	const program = buildProgram(stubContext());
	const commands = new Map<string, Set<string>>();
	for (const entry of collectCommandReference(program)) {
		// A group (`coordinator`) is not runnable; only its subcommands are, so
		// an unknown subcommand under a known group cannot resolve to the group.
		if (entry.isGroup) continue;
		const flags = new Set<string>(entry.options.flatMap((opt) => flagsOf(opt.flags)));
		flags.add("--help");
		flags.add("-h");
		commands.set(entry.name, flags);
	}
	const globalFlags = new Set<string>(
		collectGlobalOptions(program).flatMap((opt) => flagsOf(opt.flags)),
	);
	globalFlags.add("--help");
	return { commands, globalFlags };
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

const SEPARATORS = new Set(["|", "||", "&&", ";", "&", "$(", "(", ")", "`", "{", "}", "!"]);

/** Control operators, split out even when attached to a word (`out.json;`, `$(warren`). */
const OPERATOR = /(\|\||&&|\$\(|[|;&()`])/;

/** Words that run the next word as the command: `nohup warren ...`, `time warren ...`. */
const WRAPPERS = new Set(["nohup", "time", "exec", "command", "env", "builtin"]);

/**
 * A redirection word: an operator with its target attached (`>out.json`,
 * `2>&1`, `<<'EOF'`) or alone (`>`, `2>`, `<<`), when the target is the next
 * word. `<dir>/x` is a placeholder path, not a redirection.
 */
const REDIRECT = /^(?:\d?(?:>>?|>&)|<<-?|<$)(.*)$/;

/** Split an unquoted word around the control operators attached to it. */
function splitOperators(word: string): string[] {
	if (REDIRECT.test(word) && !word.includes(";") && !word.includes("|")) return [word];
	return word.split(OPERATOR).filter((part) => part !== "");
}

/** The words of a shell line, quoted words kept whole and marked, up to a comment. */
function shellWords(text: string): string[] {
	const words: string[] = [];
	const re = /"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g;
	for (const match of text.matchAll(re)) {
		if (match[3]?.startsWith("#")) break;
		if (match[3] === undefined) words.push(`"${match[1] ?? match[2] ?? ""}"`);
		else words.push(...splitOperators(match[3]));
	}
	return words;
}

/** Drop the words that come before the command itself: `VAR=x` assignments and wrappers. */
function commandWords(segment: string[]): string[] {
	let i = 0;
	while (i < segment.length && (/^\w+=/.test(segment[i] ?? "") || WRAPPERS.has(segment[i] ?? "")))
		i++;
	return segment.slice(i);
}

/** Split a shell line into simple-command segments of words (quotes removed, comments dropped). */
export function shellSegments(text: string): string[][] {
	const segments: string[][] = [[]];
	let skipTarget = false;
	for (const word of shellWords(text)) {
		if (SEPARATORS.has(word)) {
			segments.push([]);
			skipTarget = false;
		} else if (skipTarget) {
			skipTarget = false;
		} else {
			const redirect = word.match(REDIRECT);
			if (redirect) skipTarget = redirect[1] === "";
			else segments[segments.length - 1]?.push(word);
		}
	}
	return segments.map(commandWords).filter((segment) => segment.length > 0);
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

/** How many times a line runs `name` as a command word followed by an argument. */
function commandMentions(text: string, name: string): number {
	// `warren` right after `gatereeve` is GateReeve's subcommand, not the Warren CLI.
	return [...text.matchAll(new RegExp(`(?<!gatereeve)(?:^|[^\\w./-])${name}\\s+[a-z]`, "g"))]
		.length;
}

/** Problems with one command line. */
export function checkCommandLine(entry: CommandLine, surface: CliSurface): string[] {
	const where = `${entry.file}:${entry.line}`;
	const segments = shellSegments(entry.text);
	const problems = segments.flatMap((words) => {
		const [head = "", ...args] = words;
		if (head === "warren") return checkWarren(where, args, surface);
		if (head.endsWith("/dispatch.sh")) return checkDispatchHelper(where, args, surface);
		if (head === "gatereeve") return checkGatereeve(where, args);
		return [];
	});
	// Fail closed: a command the parser could not attribute is reported, never passed.
	for (const name of ["warren", "gatereeve"]) {
		const checked = segments.filter((words) => words[0] === name).length;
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

function readJson(root: string, file: string, problems: string[]): Record<string, unknown> | null {
	const abs = join(root, file);
	if (!existsSync(abs)) {
		problems.push(`${file}: missing`);
		return null;
	}
	try {
		return JSON.parse(readFileSync(abs, "utf8")) as Record<string, unknown>;
	} catch (err) {
		problems.push(`${file}: not JSON (${(err as Error).message})`);
		return null;
	}
}

interface CatalogEntry {
	readonly name?: unknown;
	readonly source?: unknown;
	readonly description?: unknown;
}

function catalogEntry(catalog: Record<string, unknown> | null): CatalogEntry | null {
	const plugins = catalog?.plugins;
	if (!Array.isArray(plugins)) return null;
	return (plugins as CatalogEntry[]).find((p) => p.name === PLUGIN) ?? null;
}

function sourcePath(entry: CatalogEntry): string | null {
	if (typeof entry.source === "string") return entry.source;
	const nested = entry.source as { path?: unknown } | undefined;
	return typeof nested?.path === "string" ? nested.path : null;
}

const HARNESS_PACKAGES = [
	{ catalog: ".claude-plugin/marketplace.json", manifest: ".claude-plugin/plugin.json" },
	{ catalog: ".agents/plugins/marketplace.json", manifest: ".codex-plugin/plugin.json" },
] as const;

function checkHarnessPackage(
	root: string,
	pkg: (typeof HARNESS_PACKAGES)[number],
	problems: string[],
): Record<string, unknown> | null {
	const catalog = readJson(root, pkg.catalog, problems);
	if (catalog !== null && catalog.name !== "warren") {
		problems.push(`${pkg.catalog}: marketplace name is not "warren"`);
	}
	const entry = catalogEntry(catalog);
	const dir = entry === null ? null : sourcePath(entry);
	if (dir === null) {
		if (catalog !== null) problems.push(`${pkg.catalog}: no ${PLUGIN} entry with a source path`);
		return null;
	}
	const manifest = readJson(root, join(dir, pkg.manifest), problems);
	if (manifest === null) return null;
	if (manifest.skills !== "./skills/")
		problems.push(`${dir}/${pkg.manifest}: skills is not "./skills/"`);
	if (typeof entry?.description === "string" && entry.description !== manifest.description) {
		problems.push(`${pkg.catalog}: description differs from ${dir}/${pkg.manifest}`);
	}
	checkSkill(root, join(dir, "skills", SKILL_NAME), problems);
	return manifest;
}

function checkSkill(root: string, dir: string, problems: string[]): void {
	const file = join(dir, "SKILL.md");
	if (!existsSync(join(root, file))) {
		problems.push(`${file}: missing`);
		return;
	}
	const front = readFileSync(join(root, file), "utf8").match(/^---\n([\s\S]*?)\n---\n/)?.[1] ?? "";
	if (!/^name: coordinator$/m.test(front))
		problems.push(`${file}: front matter name is not coordinator`);
	if (!/^description: \S.{40,}$/m.test(front))
		problems.push(`${file}: front matter description missing`);
	for (const script of ["dispatch.sh", "wait-workflow.sh"]) {
		const abs = join(root, dir, "scripts", script);
		if (!existsSync(abs) || (statSync(abs).mode & 0o111) === 0) {
			problems.push(`${dir}/scripts/${script}: missing or not executable`);
		}
	}
}

/** Problems with the catalogs, manifests and skill of both harness packages. */
export function checkPackages(root: string): string[] {
	const problems: string[] = [];
	checkSkill(root, SOURCE_SKILL.replace(/\/SKILL\.md$/, ""), problems);
	const manifests = HARNESS_PACKAGES.map((pkg) => checkHarnessPackage(root, pkg, problems));
	const [claude, codex] = manifests;
	if (claude && codex) {
		for (const field of ["name", "version", "description"] as const) {
			if (claude[field] !== codex[field]) problems.push(`manifests disagree on ${field}`);
		}
		if (claude.name !== PLUGIN) problems.push(`manifest name is not ${PLUGIN}`);
	}
	return problems;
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
