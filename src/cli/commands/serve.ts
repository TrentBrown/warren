/**
 * `warren serve` — boot the HTTP server and block until SIGINT/SIGTERM.
 *
 * Thin wrapper around `bootServer` (server/main/index.ts). The supervisor
 * (Phase 12) execs `warren serve` as one of two child processes and
 * forwards signals; this command's only job is to translate the signal
 * into a `handle.stop()` call and exit cleanly.
 *
 * `--no-auth` plumbs through to the boot config: the loopback dev-loop
 * escape hatch (SECURITY.md). The bind/data env vars are read by
 * `bootServer` itself; nothing to surface here.
 *
 * Under `--json` (warren#22) stdout carries only warren.cli/v1 records: a
 * `listening` progress record, then a `result` after shutdown. The server's
 * pino logger writes to stdout, so json mode boots it with
 * `WARREN_LOG_LEVEL=silent`, and refuses (exit 2, before boot) when the
 * operator set another level rather than override it silently.
 */

import {
	type BootServerOptions,
	bootServer,
	type WarrenServerHandle,
} from "../../server/main/index.ts";
import type { CliContext } from "../output.ts";
import {
	commandFailure,
	emitProgress,
	formatError,
	isJsonMode,
	usageFailure,
	writeResult,
} from "../output.ts";

export interface ServeArgs {
	readonly noAuth?: boolean;
	/**
	 * warren-48f8: arm the one-time browser auth handoff (mints a single-use
	 * /setup code). Set only by `warren up`; plain `warren serve` never arms it.
	 */
	readonly setupHandoff?: boolean;
}

export interface ServeDeps {
	/** Override the boot function (tests). Defaults to the live `bootServer`. */
	readonly boot?: typeof bootServer;
	/**
	 * Wait-for-shutdown signal — resolves when the operator wants the
	 * server to stop. Production wires this to SIGINT/SIGTERM. Tests
	 * resolve it immediately to exercise the cleanup path.
	 */
	readonly waitForShutdown?: () => Promise<void>;
	/**
	 * Post-boot hook (warren-c18a): called once the server is listening,
	 * before the shutdown wait. `warren up` uses it to persist the client
	 * config from the boot result while the process stays in the
	 * foreground. A throw stops the server and fails the command.
	 */
	readonly onBooted?: (handle: WarrenServerHandle) => Promise<void>;
}

export interface ServeResult {
	readonly exitCode: number;
	readonly url?: string;
}

export async function runServe(
	context: CliContext,
	deps: ServeDeps,
	args: ServeArgs,
): Promise<ServeResult> {
	const boot = deps.boot ?? bootServer;
	const waitForShutdown = deps.waitForShutdown ?? defaultWaitForShutdown;
	const env = bootEnv(context);
	if (typeof env === "number") return { exitCode: env };

	let handle: WarrenServerHandle;
	try {
		const opts: BootServerOptions = {
			env,
			...(args.noAuth === true ? { noAuth: true } : {}),
			...(args.setupHandoff === true ? { setupHandoff: true } : {}),
			...(context.now !== undefined ? { now: context.now } : {}),
		};
		handle = await boot(opts);
	} catch (err) {
		return { exitCode: commandFailure(context, err, { exitCode: 1 }).exitCode };
	}

	if (isJsonMode(context)) {
		emitProgress(context, "listening", { url: handle.url });
	} else {
		context.stdio.stdout.write(`warren listening at ${handle.url}\n`);
	}
	return serveUntilShutdown(context, deps, handle, waitForShutdown);
}

/** Run the post-boot hook, wait for the shutdown signal, then stop the server. */
async function serveUntilShutdown(
	context: CliContext,
	deps: ServeDeps,
	handle: WarrenServerHandle,
	waitForShutdown: () => Promise<void>,
): Promise<ServeResult> {
	const fail = (err: unknown, prefix: string): ServeResult => ({
		exitCode: commandFailure(context, err, { exitCode: 1, prefix }).exitCode,
		url: handle.url,
	});

	if (deps.onBooted !== undefined) {
		try {
			await deps.onBooted(handle);
		} catch (err) {
			try {
				await handle.stop();
			} catch (stopErr) {
				context.stdio.stderr.write(`warren: shutdown error: ${formatError(stopErr)}\n`);
			}
			return fail(err, "warren: post-boot step failed: ");
		}
	}

	try {
		await waitForShutdown();
	} catch (err) {
		// Surface but still go through the stop path.
		context.stdio.stderr.write(`warren: shutdown wait threw: ${formatError(err)}\n`);
	}

	try {
		await handle.stop();
	} catch (err) {
		return fail(err, "warren: shutdown error: ");
	}

	if (isJsonMode(context)) writeResult(context, { url: handle.url });
	return { exitCode: 0, url: handle.url };
}

/**
 * Block until SIGINT or SIGTERM. Resolves on first signal; a second
 * signal forces the process down via `process.exit(130)` so a stuck
 * shutdown doesn't trap the operator.
 */
function defaultWaitForShutdown(): Promise<void> {
	return new Promise((resolve) => {
		let hits = 0;
		const handler = (): void => {
			hits += 1;
			if (hits === 1) {
				resolve();
				return;
			}
			process.exit(130);
		};
		process.on("SIGINT", handler);
		process.on("SIGTERM", handler);
	});
}

/**
 * The env the server boots with. In json mode the server's stdout logger is
 * silenced (`WARREN_LOG_LEVEL=silent`); an operator-set level other than
 * `silent` is refused with a usage error, returned as its exit code.
 */
function bootEnv(context: CliContext): CliContext["env"] | number {
	if (!isJsonMode(context)) return context.env;
	const level = context.env.WARREN_LOG_LEVEL;
	if (level === undefined || level === "" || level === "silent") {
		return { ...context.env, WARREN_LOG_LEVEL: "silent" };
	}
	return usageFailure(
		context,
		`--json needs the server log off stdout, but WARREN_LOG_LEVEL is ${JSON.stringify(level)}`,
		{ hint: "unset WARREN_LOG_LEVEL (json mode then boots with it silent) or run without --json" },
	);
}
