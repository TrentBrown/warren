/**
 * The one usage-error path of the coordinator commands
 * (docs/design/coordinators.md): a `warren: <message>` stderr line and exit
 * code 2, returned rather than thrown so a command stays a pure function of
 * its context. Keeping it in one place lets the JSON output contract of
 * TrentBrown/warren#22 route these errors through its emitter in one edit.
 */

import { type CliContext, EXIT_USAGE } from "./output.ts";

export function usageError(context: CliContext, message: string): { readonly exitCode: number } {
	context.stdio.stderr.write(`warren: ${message}\n`);
	return { exitCode: EXIT_USAGE };
}

/** Parse a positive-integer flag value; `null` when it is not one. */
export function parsePositiveInt(raw: string): number | null {
	const n = Number(raw);
	return Number.isInteger(n) && n > 0 && String(n) === raw ? n : null;
}
