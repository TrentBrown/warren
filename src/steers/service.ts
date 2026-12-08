/**
 * Steering authority (docs/design/steering-authority.md): the one
 * implementation `POST /runs/:id/steer` and `GET /runs/:id/steers` call.
 *
 * `sendSteer` checks the request (shape, run, sender, workflow, question,
 * limit), then either
 *   - delivers an `answer` or `guidance` steer through the existing inbox path
 *     (`steerRun`, which keeps the harness capability and sandbox checks),
 *     writing the record just before the send and settling it after; or
 *   - refuses a `scope-change` steer: it files a grant request in the
 *     questions inbox, records the steer as `refused`, and delivers nothing.
 *
 * Every refusal before the record is written stores nothing. A runtime
 * failure after it is written leaves the record `failed` with a
 * `steer.failed` event, and the original error propagates.
 */

import { requireCoordinator } from "../coordinators/service.ts";
import { NotFoundError, ValidationError } from "../core/errors.ts";
import { generateId } from "../core/ids.ts";
import type { ActorKind, QuestionView } from "../core/wire.ts";
import {
	RUN_STEER_LIMIT,
	STEER_GRANT_KEY_PREFIX,
	type SteerSender,
	type SteerView,
} from "../core/wire-steer.ts";
import type { Repos } from "../db/repos/index.ts";
import type { RunRow, RunSteerInsert, RunSteerRow } from "../db/schema.ts";
import { assertNoSecrets } from "../questions/secrets.ts";
import { createQuestion } from "../questions/service.ts";
import type { RunEventBroker } from "../runs/events.ts";
import { appendSteerEvent, isTerminal, steerRun } from "../runs/steer.ts";
import type { Message, RuntimeProvider } from "../runtime/contract.ts";
import { deliveredBody, grantRequestQuestion, inboxFromActor, type SteerFacts } from "./compose.ts";
import {
	RunSteerLimitError,
	SteerNotCoordinatorWorkerError,
	SteerQuestionNotAnswerableError,
	SteerWorkflowMismatchError,
} from "./errors.ts";
import { parseSteerRequest, type SteerRequest } from "./parse.ts";
import { toSteerView } from "./views.ts";

export interface SteerDeps {
	readonly repos: Repos;
	readonly runtimeProvider: RuntimeProvider;
	readonly broker?: RunEventBroker;
	readonly now?: () => Date;
}

/** The `POST /runs/:id/steer` 200 body. */
export interface SteerResult {
	readonly steer: SteerView;
	/** The inbox message of a delivered steer. */
	readonly message?: Message;
	/** The grant request filed for a refused scope change. */
	readonly grantRequest?: QuestionView;
}

async function resolveSender(
	deps: SteerDeps,
	req: SteerRequest,
	run: RunRow,
): Promise<SteerSender> {
	if (req.coordinatorId === null) {
		return { kind: "operator", name: req.fromActor, verification: "asserted" };
	}
	const coordinator = await requireCoordinator(
		{ coordinators: deps.repos.coordinators },
		req.coordinatorId,
	);
	if (run.coordinatorId !== coordinator.id) {
		throw new SteerNotCoordinatorWorkerError(
			`run ${run.id} is not a worker of coordinator ${coordinator.id}`,
			{ recoveryHint: "a coordinator steers only the runs it dispatched with --parent" },
		);
	}
	return {
		kind: "coordinator",
		coordinatorId: coordinator.id,
		label: coordinator.label,
		verification: "asserted",
	};
}

async function checkQuestion(deps: SteerDeps, req: SteerRequest, run: RunRow): Promise<void> {
	if (req.questionId === null) return;
	const question = await deps.repos.questions.get(req.questionId);
	if (question === undefined) throw new NotFoundError(`question not found: ${req.questionId}`);
	const refuse = (why: string) =>
		new SteerQuestionNotAnswerableError(`question ${question.id} ${why}`, {
			recoveryHint: "an answer steer links to an open question of this run",
		});
	if (question.externalKey.startsWith(STEER_GRANT_KEY_PREFIX)) {
		throw refuse("is a scope-change grant request; a grant is never delivered as a steer");
	}
	if (question.runId !== null && question.runId !== run.id) {
		throw refuse(`belongs to run ${question.runId}`);
	}
	if (question.state !== "open") throw refuse(`is ${question.state}, not open`);
}

/** Every check that can refuse the request; none of them writes. */
async function admit(
	deps: SteerDeps,
	runId: string,
	req: SteerRequest,
): Promise<{ run: RunRow; sender: SteerSender }> {
	const run = await deps.repos.runs.require(runId);
	if (isTerminal(run.state)) {
		throw new ValidationError(`cannot steer a ${run.state} run`, {
			recoveryHint: "steering is only valid while the run is queued or running",
		});
	}
	const sender = await resolveSender(deps, req, run);
	if (req.workflowId !== null && run.workflowId !== null && req.workflowId !== run.workflowId) {
		throw new SteerWorkflowMismatchError(
			`run ${run.id} belongs to workflow ${run.workflowId}, not ${req.workflowId}`,
		);
	}
	await checkQuestion(deps, req, run);
	if ((await deps.repos.steers.countByRun(run.id)) >= RUN_STEER_LIMIT) {
		throw new RunSteerLimitError(`run ${run.id} already has ${RUN_STEER_LIMIT} steers`);
	}
	return { run, sender };
}

function recordOf(
	facts: SteerFacts,
	req: SteerRequest,
	run: RunRow,
	principal: ActorKind,
): RunSteerInsert {
	const sender = facts.sender;
	return {
		id: facts.id,
		runId: run.id,
		sentAt: facts.sentAt,
		principal,
		senderKind: sender.kind,
		senderCoordinatorId: sender.kind === "coordinator" ? sender.coordinatorId : null,
		senderLabel: sender.kind === "coordinator" ? sender.label : null,
		senderName: sender.kind === "operator" ? sender.name : null,
		senderVerification: sender.verification,
		kind: req.kind,
		kindSource: req.kindSource,
		body: req.body,
		questionId: req.questionId,
		workflowId: req.workflowId,
		runCoordinatorId: run.coordinatorId,
		runWorkflowId: run.workflowId,
		priority: req.priority,
		disposition: req.kind === "scope-change" ? "refused" : "delivered",
		messageId: null,
		grantQuestionId: null,
	};
}

/** The record fields the `steer.*` events carry. */
function eventFields(facts: SteerFacts): Record<string, unknown> {
	return {
		steerId: facts.id,
		kind: facts.kind,
		sender: facts.sender,
		questionId: facts.questionId,
		workflowId: facts.workflowId,
	};
}

async function refuseScopeChange(
	deps: SteerDeps,
	facts: SteerFacts,
	record: RunSteerInsert,
	run: RunRow,
): Promise<SteerResult> {
	assertNoSecrets({ body: facts.body });
	const { question } = await createQuestion(
		{ questions: deps.repos.questions, ...(deps.now !== undefined ? { now: deps.now } : {}) },
		grantRequestQuestion(facts, run),
	);
	const row = await deps.repos.steers.insert({ ...record, grantQuestionId: question.id });
	await appendSteerEvent(deps, run.id, "steer.refused", {
		...eventFields(facts),
		body: facts.body,
		grantQuestionId: question.id,
	});
	return { steer: toSteerView(row), grantRequest: question };
}

async function deliver(
	deps: SteerDeps,
	facts: SteerFacts,
	record: RunSteerInsert,
	req: SteerRequest,
): Promise<SteerResult> {
	// `written`: the record exists. `settled`: the runtime accepted the message
	// and the record says so. Only a failure in between is a failed delivery.
	const state: { written: boolean; settled: RunSteerRow | null } = {
		written: false,
		settled: null,
	};
	try {
		const { message } = await steerRun({
			runId: record.runId,
			body: req.body,
			messageBody: deliveredBody(facts),
			priority: req.priority,
			fromActor: inboxFromActor(facts.sender),
			eventFields: eventFields(facts),
			beforeSend: async () => {
				await deps.repos.steers.insert(record);
				state.written = true;
			},
			onSent: async (sent) => {
				state.settled = await deps.repos.steers.settle(record.id, {
					disposition: "delivered",
					messageId: sent.id,
				});
			},
			repos: deps.repos,
			runtimeProvider: deps.runtimeProvider,
			...(deps.broker !== undefined ? { broker: deps.broker } : {}),
			...(deps.now !== undefined ? { now: deps.now } : {}),
		});
		if (state.settled === null) throw new Error(`steer ${record.id} was sent but not settled`);
		return { steer: toSteerView(state.settled), message };
	} catch (err) {
		if (state.written && state.settled === null) {
			await recordFailure(deps, facts, record.runId, err);
		}
		throw err;
	}
}

/**
 * Settle a written record as failed and append `steer.failed`. The send
 * error is what the caller needs, so a second failure while recording is
 * attached to it as `cause` instead of replacing it.
 */
async function recordFailure(
	deps: SteerDeps,
	facts: SteerFacts,
	runId: string,
	err: unknown,
): Promise<void> {
	try {
		await deps.repos.steers.settle(facts.id, { disposition: "failed" });
		await appendSteerEvent(deps, runId, "steer.failed", {
			...eventFields(facts),
			error: err instanceof Error ? err.message : String(err),
		});
	} catch (recordErr) {
		if (err instanceof Error && err.cause === undefined) err.cause = recordErr;
	}
}

/** `POST /runs/:id/steer`. */
export async function sendSteer(
	deps: SteerDeps,
	runId: string,
	body: Readonly<Record<string, unknown>>,
	principal: ActorKind,
): Promise<SteerResult> {
	const req = parseSteerRequest(body);
	const { run, sender } = await admit(deps, runId, req);
	const facts: SteerFacts = {
		id: generateId("steer"),
		runId: run.id,
		sentAt: (deps.now?.() ?? new Date()).toISOString(),
		sender,
		kind: req.kind,
		kindDeclared: req.kindSource === "declared",
		body: req.body,
		questionId: req.questionId,
		workflowId: req.workflowId,
		runWorkflowId: run.workflowId,
	};
	const record = recordOf(facts, req, run, principal);
	if (req.kind === "scope-change") return await refuseScopeChange(deps, facts, record, run);
	return await deliver(deps, facts, record, req);
}

/** `GET /runs/:id/steers`: every steer of the run, oldest first; 404 for an unknown run. */
export async function listRunSteers(
	deps: Pick<SteerDeps, "repos">,
	runId: string,
): Promise<SteerView[]> {
	await deps.repos.runs.require(runId);
	return (await deps.repos.steers.listByRun(runId)).map(toSteerView);
}
