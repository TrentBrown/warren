/**
 * Error records for failures that escape the command actions (warren#22):
 * commander parse failures and unexpected throws happen before or outside
 * any command's own reporting, so `main.ts` reports them here from the raw
 * argv when the command line asked for json.
 */

import { type Command, CommanderError } from "commander";
import { errorBody, errorRecord } from "./json-contract.ts";
import { EXIT_RUN_FAILED, EXIT_USAGE, type Stdio, writeJsonLine } from "./output.ts";
import { formatCursor, parseCursor } from "./tail-cursor.ts";

/** Commander exit codes that are not failures: `--help` and `--version`. */
const NON_FAILURE_CODES = new Set([
	"commander.helpDisplayed",
	"commander.version",
	"commander.help",
]);

/** True when `argv` asks for json output (`--json`, `--output json`). */
export function argvWantsJson(argv: readonly string[]): boolean {
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--") return false;
		if (arg === "--json" || arg === "--output=json") return true;
		if (arg === "--output" && argv[i + 1] === "json") return true;
	}
	return false;
}

/** Best-effort command path from raw argv, for records written before parsing finished. */
export function commandPathFromArgv(program: Command, argv: readonly string[]): string {
	const names: string[] = [];
	let at: Command = program;
	for (const arg of argv) {
		const next = at.commands.find((c) => c.name() === arg || c.aliases().includes(arg));
		if (next === undefined) continue;
		names.push(next.name());
		at = next;
	}
	return names.length > 0 ? names.join(" ") : "warren";
}

/**
 * Write the `error` record for a failure that escaped the command actions,
 * when the command line asked for json: a commander parse failure (exit 2)
 * or an unexpected throw (exit 1, matching `resolveCliExitCode`).
 * `--help`/`--version` and failures the `preAction` hook already reported
 * write nothing. `userArgs` is argv without the interpreter and script.
 */
export function reportProgramFailure(
	program: Command,
	stdio: Stdio,
	userArgs: readonly string[],
	err: unknown,
): void {
	if (!argvWantsJson(userArgs)) return;
	const command = commandPathFromArgv(program, userArgs);
	const { cursor } = tailCursorField(command, afterFromArgv(userArgs));
	if (!(err instanceof CommanderError)) {
		const body = errorBody(err, false);
		writeJsonLine(stdio.stdout, errorRecord(command, EXIT_RUN_FAILED, body, cursor));
		return;
	}
	if (err.exitCode === 0 || NON_FAILURE_CODES.has(err.code)) return;
	if (err.code === "commander.invalidOutput") return;
	const message = err.message.replace(/^error: /, "");
	const body = errorBody(new Error(message), true);
	writeJsonLine(stdio.stdout, errorRecord(command, EXIT_USAGE, body, cursor));
}

/**
 * `tail`'s error records always carry `cursor` (warren#22): the `--after`
 * value normalized, when it parses as a cursor, else null. Other commands
 * carry none.
 */
export function tailCursorField(
	command: string,
	after: unknown,
): { readonly cursor?: string | null } {
	if (command !== "tail") return {};
	if (typeof after !== "string") return { cursor: null };
	try {
		return { cursor: formatCursor(parseCursor(after)) };
	} catch {
		return { cursor: null };
	}
}

/** The raw `--after` value from argv (`--after X` or `--after=X`), if any. */
function afterFromArgv(argv: readonly string[]): string | undefined {
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--") return undefined;
		if (arg === "--after") return argv[i + 1];
		if (arg?.startsWith("--after=")) return arg.slice("--after=".length);
	}
	return undefined;
}
