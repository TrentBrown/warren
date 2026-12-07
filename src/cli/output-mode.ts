/**
 * Global output-mode wiring for the program (warren-b61e, warren#22).
 *
 * Declares the global `--output <mode>` and `--json` flags, validates them
 * before any command runs, records the running command's full path for the
 * `warren.cli/v1` records, and hands back the `CliContext` whose `output`
 * and `command` are read lazily (commander fills `program.opts()` at parse
 * time, after `buildProgram` returns). Split out of `main.ts` so the program
 * definition there stays a list of commands.
 *
 * It also turns a commander parse failure (unknown flag, missing argument)
 * into an `error` record when the command line asked for json output, since
 * commander rejects those before any action, and so before any context
 * exists.
 */

import { type Command, CommanderError } from "commander";
import { errorBody, errorRecord } from "./json-contract.ts";
import {
	type CliContext,
	EXIT_RUN_FAILED,
	EXIT_USAGE,
	OUTPUT_MODES,
	type OutputMode,
	parseOutputMode,
	type Stdio,
	usageFailure,
	writeJsonLine,
} from "./output.ts";
import { formatCursor, parseCursor } from "./tail-cursor.ts";

/** Commander exit codes that are not failures: `--help` and `--version`. */
const NON_FAILURE_CODES = new Set([
	"commander.helpDisplayed",
	"commander.version",
	"commander.help",
]);

/** The global flag descriptions, shared with the reference walk. */
const OUTPUT_FLAG_DESCRIPTION = `global output mode: ${OUTPUT_MODES.join("|")} (default ndjson; agents script against ndjson/json, pretty is the human opt-in)`;
const JSON_FLAG_DESCRIPTION =
	"print warren.cli/v1 JSON records, one per line (same as --output json)";

/** The space-joined path of `cmd` below the root program (`plan status`). */
function commandPath(cmd: Command): string {
	const names: string[] = [];
	for (let at: Command | null = cmd; at?.parent != null; at = at.parent) {
		names.unshift(at.name());
	}
	return names.join(" ");
}

/**
 * Resolve the mode from the parsed global flags. `null` means the
 * combination is invalid: an unknown `--output`, or `--json` with an
 * explicit `--output` other than `json`.
 */
export function resolveOutputMode(opts: {
	readonly output?: string;
	readonly json?: boolean;
}): OutputMode | null {
	const mode = parseOutputMode(opts.output);
	if (mode === null) return null;
	if (opts.json !== true) return mode;
	return opts.output === undefined || mode === "json" ? "json" : null;
}

/**
 * Explicit `--output` given to the action command itself (the `plan`
 * subcommands declare their own). A defaulted value does not count.
 */
function subcommandOutput(cmd: Command): string | undefined {
	if (cmd.getOptionValueSource("output") !== "cli") return undefined;
	const value = cmd.opts().output;
	return typeof value === "string" ? value : undefined;
}

/**
 * Declare the global output flags on `program`, validate them in a
 * `preAction` hook, and return the context every command receives.
 */
export function installOutputMode(program: Command, baseContext: CliContext): CliContext {
	let command: string | undefined;
	const globalOpts = (): { output?: string; json?: boolean } =>
		program.opts() as { output?: string; json?: boolean };

	program
		.option("--output <mode>", OUTPUT_FLAG_DESCRIPTION)
		.option("--json", JSON_FLAG_DESCRIPTION);

	const context: CliContext = {
		...baseContext,
		get output(): OutputMode | undefined {
			return resolveOutputMode(globalOpts()) ?? undefined;
		},
		get command(): string | undefined {
			return command;
		},
	};

	// Reject an invalid mode before any command runs, mapping it to the
	// stable usage-error exit code (warren-b61e).
	program.hook("preAction", (_root, actionCommand) => {
		command = commandPath(actionCommand);
		const opts = globalOpts();
		const local = subcommandOutput(actionCommand);
		const invalid = resolveOutputMode(opts) === null;
		const conflict = opts.json === true && local !== undefined && local !== "json";
		if (!invalid && !conflict) return;
		const raw = local ?? opts.output;
		// An invalid mode cannot select json; report json when it was asked for.
		const reportContext: CliContext =
			opts.json === true
				? { ...baseContext, output: "json", command }
				: { ...baseContext, command };
		usageFailure(
			reportContext,
			opts.json === true
				? `--json cannot be combined with --output ${raw}`
				: `invalid --output mode ${JSON.stringify(raw)} (expected ${OUTPUT_MODES.join("|")})`,
			tailCursorField(command, actionCommand.opts().after),
		);
		throw new CommanderError(EXIT_USAGE, "commander.invalidOutput", "invalid --output mode");
	});

	return context;
}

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
 * value when it parses as a cursor, else null. Other commands carry none.
 */
function tailCursorField(command: string, after: unknown): { readonly cursor?: string | null } {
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
