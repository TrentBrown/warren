/**
 * Row → wire projections for steer records (docs/design/steering-authority.md).
 */

import type { ActorKind } from "../core/wire.ts";
import type {
	SteerSender,
	SteerSenderVerification,
	SteerSummary,
	SteerView,
} from "../core/wire-steer.ts";
import type { RunSteerSummaryRow } from "../db/repos/steers.ts";
import type { RunSteerRow } from "../db/schema.ts";

/** The asserted sender a row stores in its `sender_*` columns. */
export function senderOf(row: RunSteerRow): SteerSender {
	const verification = row.senderVerification as SteerSenderVerification;
	return row.senderKind === "coordinator"
		? {
				kind: "coordinator",
				coordinatorId: row.senderCoordinatorId ?? "",
				label: row.senderLabel,
				verification,
			}
		: { kind: "operator", name: row.senderName, verification };
}

/** One record as `GET /runs/:id/steers` returns it. */
export function toSteerView(row: RunSteerRow): SteerView {
	return {
		id: row.id,
		runId: row.runId,
		sentAt: row.sentAt,
		principal: row.principal as ActorKind,
		sender: senderOf(row),
		kind: row.kind,
		kindSource: row.kindSource,
		body: row.body,
		questionId: row.questionId,
		workflowId: row.workflowId,
		runCoordinatorId: row.runCoordinatorId,
		runWorkflowId: row.runWorkflowId,
		priority: row.priority,
		disposition: row.disposition,
		messageId: row.messageId,
		grantQuestionId: row.grantQuestionId,
	};
}

/** Group summary rows by run, keeping each run's oldest-first order. */
export function steerSummariesByRun(
	rows: readonly RunSteerSummaryRow[],
): Map<string, SteerSummary[]> {
	const byRun = new Map<string, SteerSummary[]>();
	for (const row of rows) {
		const list = byRun.get(row.runId) ?? [];
		list.push({
			id: row.id,
			kind: row.kind,
			disposition: row.disposition,
			sentAt: row.sentAt,
			senderKind: row.senderKind,
			coordinatorId: row.senderCoordinatorId,
		});
		byRun.set(row.runId, list);
	}
	return byRun;
}
