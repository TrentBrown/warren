/**
 * `warren runs` — list runs, or one coordinator's workers
 * (docs/design/coordinators.md).
 *
 * - `warren runs --parent <coordinator-id> [--changed-since <cursor>]` reads
 *   `GET /coordinators/:id/runs`: the coordinator's workers (all of them, or
 *   only the new and changed ones since the cursor) plus the next cursor. A
 *   terminal coordinator resumes from it after a restart or compaction; a
 *   Codex coordinator polls it once per turn.
 * - `warren runs [--project <id> | --agent <name>] [--limit <n>]` reads
 *   `GET /runs`.
 *
 * The worker list is never truncated, so `--limit` does not combine with
 * `--parent`: a cursor must never advance past a worker the caller did not
 * see. Output follows the CLI contract: the HTTP body through
 * `writeResult`, failures through `commandFailure`, usage errors through
 * `usageFailure` (the warren.cli/v1 contract, warren#22).
 */

import type { Command } from "commander";
import { listCoordinatorRuns } from "../../client/index.ts";
import type { ListRunsFilter, RunRow } from "../../client/types.ts";
import type { CoordinatorRunsView, CoordinatorWorker } from "../../core/wire-coordinator.ts";
import { addClientFlags, type RemoteOpts, resolveCommandClient } from "../client.ts";
import { type CliContext, usageFailure, writeResult } from "../output.ts";
import {
	parsePositiveInt,
	type RemoteDeps,
	runRemote,
	tableText as table,
} from "./remote-command.ts";

export interface RunsArgs {
	readonly parent?: string;
	readonly changedSince?: string;
	readonly project?: string;
	readonly agent?: string;
	/** Raw `--limit` value; validated here. */
	readonly limit?: string;
}

export type RunsDeps = RemoteDeps;

type Request =
	| { readonly kind: "workers"; readonly parent: string; readonly changedSince?: string }
	| { readonly kind: "runs"; readonly filter: ListRunsFilter };

/** Resolve the flags into one request, or the usage error that refuses them. */
function resolveRequest(args: RunsArgs): Request | string {
	return args.parent === undefined
		? resolveListRequest(args)
		: resolveWorkersRequest(args.parent, args);
}

function resolveListRequest(args: RunsArgs): Request | string {
	if (args.changedSince !== undefined) return "--changed-since requires --parent";
	if (args.project !== undefined && args.agent !== undefined) {
		return "--project and --agent are mutually exclusive";
	}
	const limit = args.limit !== undefined ? parsePositiveInt(args.limit) : undefined;
	if (limit === null) return "--limit must be a positive integer";
	const filter: ListRunsFilter = {
		...(args.project !== undefined ? { project: args.project } : {}),
		...(args.agent !== undefined ? { agent: args.agent } : {}),
		...(limit !== undefined ? { limit } : {}),
	};
	return { kind: "runs", filter };
}

function resolveWorkersRequest(parent: string, args: RunsArgs): Request | string {
	const flags = [
		["--project", args.project],
		["--agent", args.agent],
		["--limit", args.limit],
	] as const;
	const clash = flags.find(([, value]) => value !== undefined);
	if (clash !== undefined) return `--parent does not combine with ${clash[0]}`;
	if (parent === "") return "--parent needs a coordinator id";
	return {
		kind: "workers",
		parent,
		...(args.changedSince !== undefined ? { changedSince: args.changedSince } : {}),
	};
}

export async function runRuns(
	context: CliContext,
	deps: RunsDeps,
	args: RunsArgs,
): Promise<{ readonly exitCode: number }> {
	const request = resolveRequest(args);
	if (typeof request === "string") return { exitCode: usageFailure(context, request) };
	return runRemote(context, deps, async () => {
		if (request.kind === "workers") {
			const body = await listCoordinatorRuns(
				deps.client,
				request.parent,
				request.changedSince !== undefined ? { changedSince: request.changedSince } : {},
			);
			writeResult(context, body, renderWorkers(body));
		} else {
			const body = await deps.client.listRuns(request.filter);
			writeResult(context, body, renderRuns(body.runs));
		}
	});
}

function workerRow(w: CoordinatorWorker): string[] {
	const attention = w.attention.length === 0 ? "" : w.attention.join(",");
	// A server from before steering authority sends no `steers`.
	const steers = String((w.steers as CoordinatorWorker["steers"] | undefined)?.length ?? 0);
	return [w.id, w.state, attention, steers, w.agentName, w.projectId ?? "", w.prUrl ?? ""];
}

/** The worker table: a head line, one row per listed worker, then the cursor. */
export function renderWorkers(body: CoordinatorRunsView, empty = "(no workers changed)"): string {
	const head =
		`coordinator ${body.coordinatorId}: ${body.runs.length} listed of ${body.total}` +
		`, ${body.needsAttention} need attention`;
	const rows =
		body.runs.length === 0
			? empty
			: table(
					["id", "state", "attention", "steers", "agent", "project", "pr"],
					body.runs.map(workerRow),
				);
	return `${head}\n${rows}\ncursor: ${body.cursor}`;
}

function renderRuns(runs: readonly RunRow[]): string {
	if (runs.length === 0) return "(no runs)";
	return table(
		["id", "state", "agent", "project", "pr"],
		runs.map((r) => [r.id, r.state, r.agentName, r.projectId ?? "", r.prUrl ?? ""]),
	);
}

/** Wire `warren runs` onto the program. */
export function registerRunsCommand(program: Command, context: CliContext): void {
	addClientFlags(
		program
			.command("runs")
			.description(
				"list runs (GET /runs), or a coordinator's workers and next cursor with --parent",
			)
			.option("--parent <coordinator-id>", "list this coordinator's workers")
			.option("--changed-since <cursor>", "with --parent: only workers new or changed since")
			.option("--project <id>", "only runs of this project (not with --parent)")
			.option("--agent <name>", "only runs of this agent (not with --parent)")
			.option("--limit <n>", "how many runs (default 100, at most 500; not with --parent)"),
	).action(async (opts: RunsArgs & RemoteOpts) => {
		const { client, context: ctx } = resolveCommandClient(context, opts);
		const { url: _url, token: _token, ...args } = opts;
		process.exitCode = (await runRuns(ctx, { client }, args)).exitCode;
	});
}
