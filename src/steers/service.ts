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

import { generateId } from "../core/ids.ts";
import type { ActorKind, QuestionView } from "../core/wire.ts";
import type { SteerView } from "../core/wire-steer.ts";
import type { Repos } from "../db/repos/index.ts";
import type { RunRow, RunSteerInsert, RunSteerRow } from "../db/schema.ts";
import { assertNoSecrets } from "../questions/secrets.ts";
import { createQuestion } from "../questions/service.ts";
import type { RunEventBroker } from "../runs/events.ts";
import { appendSteerEvent, steerRun } from "../runs/steer.ts";
import type { Message, RuntimeProvider } from "../runtime/contract.ts";
import { admit } from "./admit.ts";
import { deliveredBody, grantRequestQuestion, inboxFromActor, type SteerFacts } from "./compose.ts";
import { parseSteerRequest, type SteerRequest } from "./parse.ts";
import { eventFields, recordOf } from "./record.ts";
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
