/** Operator inbox. Only the posting controller consumes a recorded answer. */
import { Command, InvalidArgumentError } from "commander";
import type { WarrenClient } from "../../client/index.ts";
import { WarrenError } from "../../core/errors.ts";
import { isId } from "../../core/ids.ts";
import { isQuestionState, QUESTION_STATES, type QuestionView } from "../../core/wire.ts";
import { STEER_GRANT_KEY_PREFIX } from "../../core/wire-steer.ts";
import { QUESTION_LIMITS } from "../../questions/parse.ts";
import { addClientFlags, type RemoteOpts, resolveCommandClient } from "../client.ts";
import { type CliContext, usageFailure, writeResult } from "../output.ts";
import { detail, plain } from "./questions-render.ts";
import { type RemoteDeps, runRemote, tableText } from "./remote-command.ts";

interface Filters extends RemoteOpts {
	readonly run?: string;
	readonly state?: string;
}

interface Choice {
	readonly option: string;
	// Commander returns true for a bare --note. Refuse it before any request.
	readonly note?: string | true;
}

type Single = { question: QuestionView };

export async function runQuestions(context: CliContext, deps: RemoteDeps, filters: Filters) {
	const { state, run } = filters;
	if (state !== undefined && !isQuestionState(state)) {
		return {
			exitCode: usageFailure(context, `--state must be one of ${QUESTION_STATES.join(", ")}`),
		};
	}
	if (run !== undefined && !isId("run", run))
		return { exitCode: usageFailure(context, "--run needs a run ID") };
	return runRemote(context, deps, async () => {
		const path = state === undefined ? "/questions" : `/questions?state=${state}`;
		const { questions: rows } = await deps.client.request<{ questions: QuestionView[] }>(path);
		// The route limits the state-selected inbox before we can match a run.
		const possiblyTruncated = rows.length >= QUESTION_LIMITS.listRows;
		const questions = run === undefined ? rows : rows.filter((q) => q.runId === run);
		const summary =
			questions.length === 0
				? "(no questions)"
				: tableText(
						["id", "state", "run", "title"],
						questions.map((q) => [q.id, q.state, q.runId ?? "-", q.title]),
					);
		const warning = possiblyTruncated
			? `\nResults may be incomplete (first ${QUESTION_LIMITS.listRows} before --run).`
			: "";
		writeResult(context, { questions, possiblyTruncated }, plain(summary) + warning);
	});
}

class ControllerRequired extends WarrenError {
	readonly code = "question_controller_required";

	constructor() {
		super(
			"Cannot verify an ordinary worker question. Use the owning controller for this decision.",
		);
	}
}

async function requireOrdinaryWorker(client: WarrenClient, q: QuestionView): Promise<void> {
	// GateReeve marks parks with the false-block label, including parks with no run.
	// A refused scope change also creates a question, even on a standard run.
	if (
		!isId("run", q.runId) ||
		q.externalKey.startsWith(STEER_GRANT_KEY_PREFIX) ||
		q.labels.some((label) => label.id === "false-block")
	) {
		throw new ControllerRequired();
	}
	const run = await client.getRun(q.runId);
	if (
		run.id !== q.runId ||
		run.projectId !== q.projectId ||
		run.deliveryMode !== "standard" ||
		run.workflowId !== null
	) {
		throw new ControllerRequired();
	}
}

export async function runQuestion(
	context: CliContext,
	deps: RemoteDeps,
	id: string,
	choice?: Choice,
) {
	if (!isId("question", id))
		return { exitCode: usageFailure(context, "expected a question ID (qst_…)") };
	if (choice?.option.trim() === "")
		return { exitCode: usageFailure(context, "--option needs an option ID") };
	if (choice?.note === true)
		return {
			exitCode: usageFailure(context, "--note needs text. Use --note=TEXT for a leading dash."),
		};
	return runRemote(context, deps, async () => {
		const path = `/questions/${id}`;
		const { client } = deps;
		const { question } = await client.request<Single>(path);
		if (question.id !== id) throw new Error("Warren returned a different question");
		if (!choice) {
			writeResult(context, { question }, detail(question));
			return;
		}
		await requireOrdinaryWorker(client, question);
		// Warren validates the option and note and atomically rejects stale answers.
		const result = await client.request<Single>(`${path}/answer`, {
			method: "POST",
			redirect: "error",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ optionId: choice.option, note: choice.note }),
		});
		writeResult(context, result, detail(result.question));
	});
}

function once(value: string, previous?: string): string {
	if (previous !== undefined) throw new InvalidArgumentError("supply this flag only once");
	return value;
}

// Commander parses group options before it dispatches a subcommand. Bind
// dash-prefixed note text here, before --run or --state can be taken as
// filters. Leave actual answer flags and help for Commander to process.
class QuestionsCommand extends Command {
	override parseOptions(argv: string[]) {
		const args: string[] = [];
		for (let i = 0; i < argv.length; i++) {
			const arg = argv[i];
			const next = argv[i + 1];
			if (
				arg === "--note" &&
				next?.startsWith("-") &&
				!/^(-h|--help|--|--(?:note|option|url|token)(?:=.*)?)$/s.test(next)
			) {
				args.push(`--note=${next}`);
				i++;
			} else if (arg !== undefined) {
				args.push(arg);
			}
		}
		return super.parseOptions(args);
	}
}

export function registerQuestionCommands(program: Command, context: CliContext): void {
	const group = addClientFlags(
		new QuestionsCommand("questions")
			.copyInheritedSettings(program)
			.description(
				`list the first ${QUESTION_LIMITS.listRows} questions before --run, oldest first (GET /questions)`,
			)
			.option("--run <id>", "select a run within the returned inbox window", once)
			.option("--state <state>", `filter by state (${QUESTION_STATES.join("|")})`, once),
	);
	program.addCommand(group);
	const list = async () => {
		const opts = group.opts<Filters>();
		const { client, context: ctx } = resolveCommandClient(context, opts);
		process.exitCode = (await runQuestions(ctx, { client }, opts)).exitCode;
	};
	group.action(list);
	group.command("list").description("list questions with the same flags as questions").action(list);

	const single = async (id: string, choice?: Choice) => {
		const opts = group.opts<Filters>();
		if (opts.run !== undefined || opts.state !== undefined) {
			process.exitCode = usageFailure(context, "--run and --state only apply to the question list");
			return;
		}
		const { client, context: ctx } = resolveCommandClient(context, opts);
		process.exitCode = (await runQuestion(ctx, { client }, id, choice)).exitCode;
	};
	group
		.command("show")
		.argument("<id>", "question ID (qst_xxx)")
		.description("show a question, its options and outcomes")
		.action(async (id: string) => single(id));
	group
		.command("answer")
		.argument("<id>", "question ID (qst_xxx)")
		.description("relay a human's explicit choice for an ordinary worker question")
		.requiredOption("--option <id>", "option ID chosen by the human", once)
		// With a required value Commander consumes even --help as answer text.
		.option(
			"--note [text]",
			"supply the human's note when required. Use --note=TEXT for literal command flags",
			once,
		)
		.action(single);
}
