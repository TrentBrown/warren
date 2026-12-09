/**
 * The CLI surface the coordinator plugin's drift check holds command lines
 * to (`check-coordinator-plugin.ts`, warren#32): every runnable command path
 * of the commander program and the flags it defines.
 */

import { buildProgram } from "../src/cli/main.ts";
import type { CliContext } from "../src/cli/output.ts";
import { collectCommandReference, collectGlobalOptions } from "../src/cli/reference.ts";

/** The CLI surface a command line is checked against. */
export interface CliSurface {
	/** Command path ("coordinator start") -> its long and short flags. */
	readonly commands: ReadonlyMap<string, ReadonlySet<string>>;
	/** Flags the program itself defines (`--json`, `--output`, ...). */
	readonly globalFlags: ReadonlySet<string>;
	/** Flags that take a value (`--parent <id>`), per command path and `""` for the program. */
	readonly valuedFlags: ReadonlyMap<string, ReadonlySet<string>>;
	/** Command path -> how many positional arguments it accepts (Infinity when variadic). */
	readonly maxArgs: ReadonlyMap<string, number>;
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
	const valuedFlags = new Map<string, Set<string>>();
	const maxArgs = new Map<string, number>();
	for (const entry of collectCommandReference(program)) {
		// A group (`coordinator`) is not runnable; only its subcommands are, so
		// an unknown subcommand under a known group cannot resolve to the group.
		if (entry.isGroup) continue;
		const flags = new Set<string>(entry.options.flatMap((opt) => flagsOf(opt.flags)));
		flags.add("--help");
		flags.add("-h");
		commands.set(entry.name, flags);
		valuedFlags.set(entry.name, valuedOf(entry.options));
		const variadic = entry.arguments.some((arg) => arg.variadic);
		maxArgs.set(entry.name, variadic ? Number.POSITIVE_INFINITY : entry.arguments.length);
	}
	const globals = collectGlobalOptions(program);
	const globalFlags = new Set<string>(globals.flatMap((opt) => flagsOf(opt.flags)));
	globalFlags.add("--help");
	valuedFlags.set("", valuedOf(globals));
	return { commands, globalFlags, valuedFlags, maxArgs };
}

/** The flags of options that take a value (`<value>` or `[value]`). */
function valuedOf(options: readonly { readonly flags: string }[]): Set<string> {
	return new Set(
		options.filter((opt) => /[<[]/.test(opt.flags)).flatMap((opt) => flagsOf(opt.flags)),
	);
}
