/**
 * `warren steer` and `warren steers` — steering authority
 * (docs/design/steering-authority.md).
 *
 * - `warren steer <run-id> <message>` posts `POST /runs/:id/steer`. `--kind`
 *   says what the steer is; `--parent` names the sending coordinator (and then
 *   `--kind` is required, as the API requires); `--question` links an answer
 *   to its open question; `--workflow` names the sender's workflow; `--from`
 *   is an operator's display name. A message of `-` is read from stdin.
 *   Exit 0 when delivered. A scope change is always refused: the result
 *   record (with the grant request) is printed and the exit code is 1, so a
 *   script never mistakes a refusal for delivery.
 * - `warren steers <run-id>` prints the run's steer records, oldest first.
 *
 * Output follows the warren.cli/v1 contract (warren#22): the HTTP body
 * through `writeResult`, failures through `commandFailure`, usage errors
 * through `usageFailure`.
 */

import type { Command } from "commander";
import { listSteers, type SteerRunInput, type SteerRunResponse } from "../../client/index.ts";
import { INBOX_PRIORITIES, type InboxPriority } from "../../core/wire.ts";
import { STEER_KINDS, type SteerKind, type SteerView } from "../../core/wire-steer.ts";
import { addClientFlags, type RemoteOpts, resolveCommandClient } from "../client.ts";
import { type CliContext, EXIT_RUN_FAILED, usageFailure, writeResult } from "../output.ts";
import { type RemoteDeps, runRemote, tableText } from "./remote-command.ts";

export interface SteerDeps extends RemoteDeps {
	/** Reads the message when it is `-`; defaults to all of stdin. */
	readonly readStdin?: () => Promise<string>;
}

export interface SteerArgs {
	readonly runId: string;
	readonly message: string;
	readonly kind?: string;
	readonly parent?: string;
	readonly question?: string;
	readonly workflow?: string;
	readonly priority?: string;
	readonly from?: string;
}

type Result = { readonly exitCode: number };

/** The request body, or the usage error that refuses the flags before any request. */
function steerInput(args: SteerArgs, body: string): SteerRunInput | string {
	if (args.kind !== undefined && !(STEER_KINDS as readonly string[]).includes(args.kind)) {
		return `--kind must be one of: ${STEER_KINDS.join(", ")}`;
	}
	if (
		args.priority !== undefined &&
		!(INBOX_PRIORITIES as readonly string[]).includes(args.priority)
	) {
		return `--priority must be one of: ${INBOX_PRIORITIES.join(", ")}`;
	}
	if (args.parent !== undefined && args.kind === undefined) {
		return `--parent needs --kind (${STEER_KINDS.join(", ")}): a coordinator states what its steer is`;
	}
	if (args.parent !== undefined && args.from !== undefined) {
		return "--from names an operator; it does not combine with --parent";
	}
	return {
		body,
		...(args.kind !== undefined ? { kind: args.kind as SteerKind } : {}),
		...(args.parent !== undefined ? { coordinatorId: args.parent } : {}),
		...(args.question !== undefined ? { questionId: args.question } : {}),
		...(args.workflow !== undefined ? { workflowId: args.workflow } : {}),
		...(args.priority !== undefined ? { priority: args.priority as InboxPriority } : {}),
		...(args.from !== undefined ? { fromActor: args.from } : {}),
	};
}

function prettySteer(body: SteerRunResponse): string {
	const s = body.steer;
	const head = `${s.id}  ${s.disposition}  ${s.kind}${s.kindSource === "default" ? " (undeclared)" : ""}  run ${s.runId}`;
	if (body.grantRequest !== undefined) {
		return `${head}\nscope change refused; grant request ${body.grantRequest.id} is waiting for the operator`;
	}
	return `${head}\nmessage ${body.message?.id ?? "-"}`;
}

/** `warren steer <run-id> <message>`. */
export async function runSteer(
	context: CliContext,
	deps: SteerDeps,
	args: SteerArgs,
): Promise<Result> {
	if (args.runId === "") return { exitCode: usageFailure(context, "run id is required") };
	const message =
		args.message === "-" ? await (deps.readStdin ?? (() => Bun.stdin.text()))() : args.message;
	if (message.trim() === "") {
		return { exitCode: usageFailure(context, "the steer message is empty") };
	}
	const input = steerInput(args, message);
	if (typeof input === "string") return { exitCode: usageFailure(context, input) };
	let refused = false;
	const result = await runRemote(context, deps, async () => {
		const body = await deps.client.steer(args.runId, input);
		refused = body.steer.disposition === "refused";
		writeResult(context, body, prettySteer(body));
	});
	return result.exitCode === 0 && refused ? { exitCode: EXIT_RUN_FAILED } : result;
}

function steerRow(s: SteerView): string[] {
	const sender =
		s.sender.kind === "coordinator"
			? s.sender.coordinatorId
			: `operator${s.sender.name !== null ? `:${s.sender.name}` : ""}`;
	return [s.id, s.sentAt, s.kind, s.disposition, sender, s.questionId ?? s.grantQuestionId ?? ""];
}

/** `warren steers <run-id>`. */
export async function runSteers(
	context: CliContext,
	deps: RemoteDeps,
	args: { readonly runId: string },
): Promise<Result> {
	if (args.runId === "") return { exitCode: usageFailure(context, "run id is required") };
	return runRemote(context, deps, async () => {
		const body = await listSteers(deps.client, args.runId);
		const pretty =
			body.steers.length === 0
				? "(no steers)"
				: tableText(
						["id", "sentAt", "kind", "disposition", "sender", "question"],
						body.steers.map(steerRow),
					);
		writeResult(context, body, pretty);
	});
}

/** Wire `warren steer` and `warren steers` onto the program. */
export function registerSteerCommands(program: Command, context: CliContext): void {
	addClientFlags(
		program
			.command("steer")
			.description(
				"record and send a steer to a run, or refuse a scope change (POST /runs/:id/steer)",
			)
			.argument("<run-id>", "the run to steer")
			.argument("<message>", "the message; `-` reads it from stdin")
			.option("--kind <kind>", `what the steer is: ${STEER_KINDS.join(", ")} (default guidance)`)
			.option("--parent <coordinator-id>", "send as this coordinator (the run must be its worker)")
			.option("--question <question-id>", "with --kind answer: the open question it answers")
			.option("--workflow <id>", "the sender's workflow ID")
			.option("--priority <priority>", `inbox priority: ${INBOX_PRIORITIES.join(", ")}`)
			.option("--from <name>", "the operator's display name (not with --parent)"),
	).action(
		async (
			runId: string,
			message: string,
			opts: Omit<SteerArgs, "runId" | "message"> & RemoteOpts,
		) => {
			const { client, context: ctx } = resolveCommandClient(context, opts);
			const { url: _url, token: _token, ...flags } = opts;
			process.exitCode = (await runSteer(ctx, { client }, { runId, message, ...flags })).exitCode;
		},
	);
	addClientFlags(
		program
			.command("steers")
			.description("list a run's steer records, oldest first (GET /runs/:id/steers)")
			.argument("<run-id>", "the run"),
	).action(async (runId: string, opts: RemoteOpts) => {
		const { client, context: ctx } = resolveCommandClient(context, opts);
		process.exitCode = (await runSteers(ctx, { client }, { runId })).exitCode;
	});
}
