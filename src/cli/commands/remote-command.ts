/**
 * Shared scaffolding of the coordinator commands (`warren coordinator`,
 * `warren runs`; docs/design/coordinators.md): probe the server, run the
 * request, and map a thrown error through `commandFailure`. Also parses a
 * positive-integer flag and renders a table to a string for `writeResult`'s
 * pretty argument.
 */

import type { WarrenClient } from "../../client/index.ts";
import { type CliContext, commandFailure, EXIT_SERVER_UNREACHABLE } from "../output.ts";
import { renderTable } from "../table.ts";
import { probeOrReport } from "./probe.ts";

export interface RemoteDeps {
	readonly client: WarrenClient;
	readonly probeTimeoutMs?: number;
}

/** Probe, then run `work`; exit 3 when unreachable, the error's code when it throws. */
export async function runRemote(
	context: CliContext,
	deps: RemoteDeps,
	work: () => Promise<void>,
): Promise<{ readonly exitCode: number }> {
	if (!(await probeOrReport(context, deps.client, deps.probeTimeoutMs))) {
		return { exitCode: EXIT_SERVER_UNREACHABLE };
	}
	try {
		await work();
		return { exitCode: 0 };
	} catch (err) {
		return commandFailure(context, err);
	}
}

/** Parse a positive-integer flag value; `null` when it is not one. */
export function parsePositiveInt(raw: string): number | null {
	const n = Number(raw);
	return Number.isInteger(n) && n > 0 && String(n) === raw ? n : null;
}

/** An aligned table as one string (no trailing newline). */
export function tableText(header: readonly string[], rows: readonly (readonly string[])[]): string {
	const out: string[] = [];
	renderTable({ write: (chunk) => out.push(chunk) }, header, rows);
	return out.join("").trimEnd();
}
