/**
 * Registration for the agent-facing run read/control commands (warren-b048,
 * pl-882c step 11): `show`, `wait` (and `wait --parent`, warren#27), `tail`, `cancel`. Extracted from
 * `main.ts` to keep that file under the 500-line size budget; each action is
 * the same thin argv→command-function dispatch as the rest of the CLI.
 */

import type { Command } from "commander";
import { addClientFlags, type RemoteOpts, resolveCommandClient } from "./client.ts";
import { runCancel } from "./commands/cancel.ts";
import { runShow } from "./commands/show.ts";
import { runTail } from "./commands/tail.ts";
import { runWait } from "./commands/wait.ts";
import { resolveWaitRequest, runWaitParent, type WaitFlags } from "./commands/wait-parent.ts";
import { type CliContext, usageFailure } from "./output.ts";

/** Wire `warren show|wait|tail|cancel` onto the program. */
export function registerRunCommands(program: Command, context: CliContext): void {
	addClientFlags(
		program
			.command("show")
			.description("render a run's detail (GET /runs/:id; json mode is the raw run document)")
			.argument("<run-id>", "run id")
			.option(
				"--summary",
				"emit a compact projection (id, state, failureReason, prUrl, costUsd, endedAt)",
			),
	).action(async (runId: string, opts: { summary?: boolean } & RemoteOpts) => {
		const { client, context: ctx } = resolveCommandClient(context, opts);
		const result = await runShow(ctx, { client }, { runId, summary: opts.summary === true });
		process.exitCode = result.exitCode;
	});

	addClientFlags(
		program
			.command("wait")
			.description(
				"poll a run to its terminal state (exit 0 on succeeded), or with --parent until any of a coordinator's workers changes",
			)
			.argument("[run-id]", "run id (or use --parent)")
			.option("--parent <coordinator-id>", "wait for any change to this coordinator's workers")
			.option("--changed-since <cursor>", "with --parent: resume from this cursor")
			.option(
				"--timeout <duration>",
				"overall budget: seconds or a duration such as 90s, 10m, 1h30m (default 30m; with --parent at most 24h)",
			)
			.option(
				"--summary",
				"emit a compact projection (id, state, failureReason, prUrl, costUsd, endedAt)",
			),
	).action(async (runId: string | undefined, opts: WaitFlags & RemoteOpts) => {
		const request = resolveWaitRequest(runId, opts);
		if (typeof request === "string") {
			process.exitCode = usageFailure(context, request);
			return;
		}
		const { client, context: ctx } = resolveCommandClient(context, opts);
		const result =
			request.kind === "parent"
				? await runWaitParent(ctx, { client }, request)
				: await runWait(
						ctx,
						{ client },
						{
							runId: request.runId,
							summary: opts.summary === true,
							...(request.timeoutMs !== undefined ? { timeoutMs: request.timeoutMs } : {}),
						},
					);
		process.exitCode = result.exitCode;
	});

	addClientFlags(
		program
			.command("tail")
			.description("stream a run's events (GET /runs/:id/events; SIGINT detaches, exit 130)")
			.argument("<run-id>", "run id")
			.option("--no-follow", "drain the current backlog and exit instead of following")
			.option("--from-seq <n>", "replay only events after this seq", (v) => Number(v))
			.option("--after <cursor>", "resume after a cursor a --json record reported (or a seq)"),
	).action(async (runId: string, opts: TailOpts & RemoteOpts) => {
		const { client, context: ctx } = resolveCommandClient(context, opts);
		const result = await runTail(
			ctx,
			{ client },
			{
				runId,
				follow: opts.follow,
				...(opts.fromSeq !== undefined ? { fromSeq: opts.fromSeq } : {}),
				...(opts.after !== undefined ? { after: opts.after } : {}),
			},
		);
		process.exitCode = result.exitCode;
	});

	addClientFlags(
		program
			.command("cancel")
			.description("cancel a non-terminal run (POST /runs/:id/cancel; idempotent)")
			.argument("<run-id>", "run id")
			.option("--reason <text>", "operator note recorded on the cancel"),
	).action(async (runId: string, opts: { reason?: string } & RemoteOpts) => {
		const { client, context: ctx } = resolveCommandClient(context, opts);
		const result = await runCancel(
			ctx,
			{ client },
			{ runId, ...(opts.reason !== undefined ? { reason: opts.reason } : {}) },
		);
		process.exitCode = result.exitCode;
	});
}

/** Parsed `warren tail` flags. */
interface TailOpts {
	readonly follow: boolean;
	readonly fromSeq?: number;
	readonly after?: string;
}
