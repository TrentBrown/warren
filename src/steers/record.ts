/**
 * The stored record and the event fields of a steer
 * (docs/design/steering-authority.md), split out of `./service.ts` (file size).
 */

import type { ActorKind } from "../core/wire.ts";
import type { RunRow, RunSteerInsert } from "../db/schema.ts";
import type { SteerFacts } from "./compose.ts";
import type { SteerRequest } from "./parse.ts";

/** The `run_steers` row for an admitted steer, before delivery settles it. */
export function recordOf(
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
export function eventFields(facts: SteerFacts): Record<string, unknown> {
	return {
		steerId: facts.id,
		kind: facts.kind,
		sender: facts.sender,
		questionId: facts.questionId,
		workflowId: facts.workflowId,
	};
}
