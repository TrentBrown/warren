/**
 * `warren coordinator start|show|list` — coordinator identity
 * (docs/design/coordinators.md).
 *
 * A coordinating session runs `warren coordinator start` once and keeps the
 * returned `crd_` ID. It tags each dispatch with `warren run --parent <id>`
 * and reads its workers with `warren runs --parent <id>`. `list` recovers a
 * lost ID (newest first, with labels); `show` confirms one.
 *
 * Output follows the CLI contract: the success document goes through
 * `writeResult` (`{coordinator}` or `{coordinators}`), failures through
 * `commandFailure`, usage errors through `usageFailure` (the warren.cli/v1 contract, warren#22).
 */

import type { Command } from "commander";
import { createCoordinator, getCoordinator, listCoordinators } from "../../client/index.ts";
import type { CoordinatorView } from "../../core/wire-coordinator.ts";
import { addClientFlags, type RemoteOpts, resolveCommandClient } from "../client.ts";
import { type CliContext, usageFailure, writeResult } from "../output.ts";
import {
	parsePositiveInt,
	type RemoteDeps,
	runRemote as remote,
	tableText,
} from "./remote-command.ts";

export type CoordinatorDeps = RemoteDeps;

type Result = { readonly exitCode: number };

function prettyCoordinator(c: CoordinatorView): string {
	return `${c.id}  ${c.createdAt}  ${c.label ?? "(no label)"}`;
}

/** `warren coordinator start [--label <text>]`. */
export function runCoordinatorStart(
	context: CliContext,
	deps: CoordinatorDeps,
	args: { readonly label?: string },
): Promise<Result> {
	return remote(context, deps, async () => {
		const body = await createCoordinator(
			deps.client,
			args.label !== undefined ? { label: args.label } : {},
		);
		writeResult(context, body, prettyCoordinator(body.coordinator));
	});
}

/** `warren coordinator show <id>`. */
export async function runCoordinatorShow(
	context: CliContext,
	deps: CoordinatorDeps,
	args: { readonly id: string },
): Promise<Result> {
	if (args.id === "") return { exitCode: usageFailure(context, "coordinator id is required") };
	return remote(context, deps, async () => {
		const body = await getCoordinator(deps.client, args.id);
		writeResult(context, body, prettyCoordinator(body.coordinator));
	});
}

/** `warren coordinator list [--limit <n>]`. */
export async function runCoordinatorList(
	context: CliContext,
	deps: CoordinatorDeps,
	args: { readonly limit?: string },
): Promise<Result> {
	const limit = args.limit !== undefined ? parsePositiveInt(args.limit) : undefined;
	if (limit === null)
		return { exitCode: usageFailure(context, "--limit must be a positive integer") };
	return remote(context, deps, async () => {
		const body = await listCoordinators(deps.client, limit !== undefined ? { limit } : {});
		writeResult(context, body, renderCoordinators(body.coordinators));
	});
}

function renderCoordinators(coordinators: readonly CoordinatorView[]): string {
	if (coordinators.length === 0) return "(no coordinators)";
	return tableText(
		["id", "createdAt", "label"],
		coordinators.map((c) => [c.id, c.createdAt, c.label ?? ""]),
	);
}

/** Wire `warren coordinator start|show|list` onto the program. */
export function registerCoordinatorCommands(program: Command, context: CliContext): void {
	const group = program
		.command("coordinator")
		.description("durable coordinator IDs for tagging and listing worker runs (/coordinators)");
	addClientFlags(
		group
			.command("start")
			.description("create a coordinator and print its ID (POST /coordinators)")
			.option("--label <text>", "a human-readable hint, at most 200 characters"),
	).action(async (opts: { label?: string } & RemoteOpts) => {
		const { client, context: ctx } = resolveCommandClient(context, opts);
		const args = opts.label !== undefined ? { label: opts.label } : {};
		process.exitCode = (await runCoordinatorStart(ctx, { client }, args)).exitCode;
	});
	addClientFlags(
		group
			.command("show")
			.description("show one coordinator (GET /coordinators/:id)")
			.argument("<coordinator-id>", "coordinator id (crd_xxx)"),
	).action(async (id: string, opts: RemoteOpts) => {
		const { client, context: ctx } = resolveCommandClient(context, opts);
		process.exitCode = (await runCoordinatorShow(ctx, { client }, { id })).exitCode;
	});
	addClientFlags(
		group
			.command("list")
			.description("list coordinators, newest first (GET /coordinators)")
			.option("--limit <n>", "how many to list (default 50, at most 500)"),
	).action(async (opts: { limit?: string } & RemoteOpts) => {
		const { client, context: ctx } = resolveCommandClient(context, opts);
		const args = opts.limit !== undefined ? { limit: opts.limit } : {};
		process.exitCode = (await runCoordinatorList(ctx, { client }, args)).exitCode;
	});
}
