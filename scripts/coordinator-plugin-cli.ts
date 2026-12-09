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
