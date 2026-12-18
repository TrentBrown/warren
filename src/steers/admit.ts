/**
 * The admission checks of a steer (docs/design/steering-authority.md), split
 * out of `./service.ts` (file size): the run, the sender, the workflow, the
 * answered question and the per-run limit. None of them writes, so a refused
 * steer stores nothing.
 */

import { requireCoordinator } from "../coordinators/service.ts";
import { NotFoundError, ValidationError } from "../core/errors.ts";
import { RUN_STEER_LIMIT, STEER_GRANT_KEY_PREFIX, type SteerSender } from "../core/wire-steer.ts";
import type { Repos } from "../db/repos/index.ts";
import { REMOTE_WORKER } from "../db/repos/runs-remote.ts";
import type { RunRow } from "../db/schema.ts";
import { isTerminal } from "../runs/steer.ts";
import {
	RunSteerLimitError,
	SteerNotCoordinatorWorkerError,
	SteerQuestionNotAnswerableError,
	SteerWorkflowMismatchError,
} from "./errors.ts";
import type { SteerRequest } from "./parse.ts";

type AdmitDeps = { readonly repos: Repos };

async function resolveSender(
	deps: AdmitDeps,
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

async function checkQuestion(deps: AdmitDeps, req: SteerRequest, run: RunRow): Promise<void> {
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
export async function admit(
	deps: AdmitDeps,
	runId: string,
	req: SteerRequest,
): Promise<{ run: RunRow; sender: SteerSender }> {
	const run = await deps.repos.runs.require(runId);
	if (run.workerId === REMOTE_WORKER) throw new ValidationError("Cannot steer a remote fixture");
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
