/**
 * Shared reachability probe for the remote CLI commands (warren-00df).
 *
 * Every command that talks to a remote warren probes first, turning a down
 * server into a friendly `warren: <error>` stderr line instead of a raw
 * fetch stack. `plan-run` and `plan-status` carried identical copies of
 * this helper, grandfathered in the dups allowlist.
 */

import type { WarrenClient } from "../../client/index.ts";
import {
	type CliContext,
	commandFailure,
	EXIT_SERVER_UNREACHABLE,
	usageFailure,
} from "../output.ts";

/**
 * Probe the remote warren, mapping an unreachable server to a stderr line
 * (and, in json mode, an `error` record with exit code 3). Returns true
 * when the server answered.
 */
export async function probeOrReport(
	context: CliContext,
	client: WarrenClient,
	probeTimeoutMs?: number,
	failure: { readonly cursor?: string | null } = {},
): Promise<boolean> {
	try {
		await (probeTimeoutMs !== undefined ? client.probe(probeTimeoutMs) : client.probe());
		return true;
	} catch (err) {
		commandFailure(context, err, { exitCode: EXIT_SERVER_UNREACHABLE, ...failure });
		return false;
	}
}

/**
 * The shared preamble of the remote run commands (`show`, `wait`, `tail`,
 * `cancel`): a run id is required, and the server must answer the probe.
 * Returns the failure result to return, or null when the command may
 * proceed. Mirrors {@link guardRemotePlanRun}.
 */
export async function guardRemoteRun(
	context: CliContext,
	client: WarrenClient,
	runId: string,
	probeTimeoutMs?: number,
	failure: { readonly cursor?: string | null } = {},
): Promise<{ readonly exitCode: number } | null> {
	if (runId === "") {
		return { exitCode: usageFailure(context, "run id is required", failure) };
	}
	if (!(await probeOrReport(context, client, probeTimeoutMs, failure))) {
		return { exitCode: EXIT_SERVER_UNREACHABLE };
	}
	return null;
}

/**
 * The shared preamble of the remote plan-run commands (`plan status`,
 * `plan cancel`): a plan-run id is required, and the server must answer the
 * probe. Returns the failure result to return, or null when the command may
 * proceed.
 */
export async function guardRemotePlanRun(
	context: CliContext,
	client: WarrenClient,
	planRunId: string,
	probeTimeoutMs?: number,
): Promise<{ readonly exitCode: number } | null> {
	if (planRunId === "") {
		return { exitCode: usageFailure(context, "plan-run id is required") };
	}
	if (!(await probeOrReport(context, client, probeTimeoutMs))) {
		return { exitCode: EXIT_SERVER_UNREACHABLE };
	}
	return null;
}
