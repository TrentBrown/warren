/**
 * The per-line command checks of the coordinator plugin's guard
 * (`check-coordinator-plugin.ts`, warren#32): a classified `warren` line
 * must name a runnable command path, use only its flags and at most its
 * positional arguments, and carry `--json`; a `dispatch.sh` line takes
 * `warren run` flags without `--json`; a `gatereeve warren status` line
 * carries `--json`, and `dispatch` or `answer` lines must not.
 */

import type { CliSurface } from "./coordinator-plugin-cli.ts";
import { classifyLine } from "./coordinator-plugin-shell.ts";

/** One logical command line inside fenced code. */
export interface CommandLine {
	readonly file: string;
	readonly line: number;
	readonly text: string;
}

/** The longest command path the words name, or null. */
function resolveCommand(words: readonly string[], surface: CliSurface): string | null {
	let best: string | null = null;
	for (let i = 0; i < words.length; i++) {
		const word = words[i] ?? "";
		// A command path is made of plain words: a quoted "coordinator show"
		// is one argument, never two path words.
		if (word.startsWith("-") || /\s/.test(word)) break;
		const path = words.slice(0, i + 1).join(" ");
		if (surface.commands.has(path)) best = path;
	}
	return best;
}

/** A word as the program receives it, without the quotes the shell removes. */
function unquote(word: string): string {
	return word.replace(/^["'](.*)["']$/, "$1");
}

/** The options and positional count of the words after a command path. */
interface ParsedArgs {
	/** Option names as given (`--reason=x` is `--reason`), option values excluded. */
	readonly flags: string[];
	readonly positional: number;
	/** Whether the exact switch `--json` was given (`--json=x` is not it). */
	readonly json: boolean;
	/** Options written `--flag=value`. */
	readonly assigned: string[];
}

/**
 * Read words the way commander does: an option that takes a value consumes
 * the next word unless written `--flag=value`, and every word after `--` is
 * positional.
 */
function parseArgs(words: readonly string[], valued: (flag: string) => boolean): ParsedArgs {
	const flags: string[] = [];
	let positional = 0;
	let json = false;
	const assigned: string[] = [];
	let endOfOptions = false;
	for (let i = 0; i < words.length; i++) {
		const word = words[i] ?? "";
		if (endOfOptions || !/^--?[A-Za-z]/.test(word)) {
			if (!endOfOptions && word === "--") endOfOptions = true;
			else positional++;
			continue;
		}
		const name = word.split("=")[0] ?? word;
		flags.push(name);
		if (word === "--json") json = true;
		if (word.includes("=")) assigned.push(name);
		else if (valued(name)) i++;
	}
	return { flags, positional, json, assigned };
}

function valuedIn(surface: CliSurface, command: string): (flag: string) => boolean {
	return (flag) =>
		Boolean(surface.valuedFlags.get(command)?.has(flag) || surface.valuedFlags.get("")?.has(flag));
}

function checkWarren(where: string, args: string[], surface: CliSurface): string[] {
	const command = resolveCommand(args, surface);
	if (command === null) return [`${where}: unknown warren command "${args.join(" ")}"`];
	const known = surface.commands.get(command) ?? new Set<string>();
	const parsed = parseArgs(args.slice(command.split(" ").length), valuedIn(surface, command));
	const problems = parsed.flags
		.filter((flag) => !known.has(flag) && !surface.globalFlags.has(flag))
		.map((flag) => `${where}: \`warren ${command}\` has no flag ${flag}`);
	for (const flag of parsed.assigned) {
		const knownFlag = known.has(flag) || surface.globalFlags.has(flag);
		if (knownFlag && !valuedIn(surface, command)(flag)) {
			problems.push(`${where}: \`warren ${command}\` flag ${flag} takes no value`);
		}
	}
	const max = surface.maxArgs.get(command) ?? 0;
	if (parsed.positional > max) {
		problems.push(
			`${where}: \`warren ${command}\` takes at most ${max} arguments, got ${parsed.positional}`,
		);
	}
	if (!parsed.json) {
		problems.push(`${where}: \`warren ${command}\` without --json`);
	}
	return problems;
}

function checkDispatchHelper(where: string, args: string[], surface: CliSurface): string[] {
	const known = surface.commands.get("run") ?? new Set<string>();
	const valued = valuedIn(surface, "run");
	const { flags, json, assigned } = parseArgs(args, valued);
	const problems = flags
		.filter((flag) => !known.has(flag) && !surface.globalFlags.has(flag))
		.map((flag) => `${where}: \`warren run\` has no flag ${flag} (dispatch.sh passes it on)`);
	for (const flag of assigned) {
		if ((known.has(flag) || surface.globalFlags.has(flag)) && !valued(flag)) {
			problems.push(`${where}: \`warren run\` flag ${flag} takes no value`);
		}
	}
	if (json || flags.includes("--json")) {
		problems.push(`${where}: dispatch.sh adds --json itself`);
	}
	return problems;
}

const GATEREEVE_NEEDS_JSON = new Set(["status"]);
const GATEREEVE_REFUSES_JSON = new Set(["dispatch", "answer"]);

/** GateReeve `warren` options that take a value, so a value is never read as a flag. */
const GATEREEVE_VALUED = new Set([
	"--host-config",
	"--grant",
	"--request-id",
	"--cwd",
	"--ci-remedy-policy",
	"--timeout-seconds",
	"--option",
	"--note",
	"--label",
	"--ledger-root",
]);

function checkGatereeve(where: string, args: string[]): string[] {
	if (args[0] !== "warren") return [];
	const sub = args[1] ?? "";
	const { flags, json } = parseArgs(args.slice(2), (flag) => GATEREEVE_VALUED.has(flag));
	if (GATEREEVE_NEEDS_JSON.has(sub) && !json) {
		return [`${where}: \`gatereeve warren ${sub}\` without --json`];
	}
	if (GATEREEVE_REFUSES_JSON.has(sub) && flags.includes("--json")) {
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
