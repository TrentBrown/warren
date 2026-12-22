import { ValidationError } from "../../core/errors.ts";
import type { Repos } from "../../db/repos/index.ts";
import type { RunRow } from "../../db/schema.ts";
import { parseFinalizeResultEnvelope } from "../k8s/finalize-wire.ts";
import type { WorkerHistory } from "./history.ts";
import type { Descriptor } from "./identity.ts";

function success(
	value: ReturnType<typeof parseFinalizeResultEnvelope>["result"],
	branch: string | null,
) {
	return (
		value.pushed &&
		!value.emptyPush &&
		!value.dirty &&
		value.commitsAhead === 1 &&
		value.commitsAheadBase === "main" &&
		value.prBranch === branch &&
		!value.delivery &&
		!value.dirtyPaths?.length &&
		!value.workspacePlansBody &&
		Object.keys(value.artifacts).length === 0 &&
		value.events.length === 0 &&
		value.stages.length === 2 &&
		value.stages[0]?.stage === "branch_push" &&
		value.stages[1]?.stage === "commits_ahead" &&
		value.stages.every((s) => s.status === "ok" && s.error === undefined)
	);
}

// The caller serializes authenticated callbacks with control operations. Every
// reply that authorizes a push or acknowledges a result follows a durable write.
export class WorkerFinalization {
	constructor(
		private readonly history: WorkerHistory,
		private readonly change: Repos["runs"]["remoteChange"],
		private readonly requireRecovery: () => void,
	) {}
	async intent(row: RunRow, d: Descriptor, exit: number) {
		if (!Number.isInteger(exit) || exit < 0 || exit > 255)
			throw new ValidationError("Invalid worker exit");
		if (d.exit !== undefined && d.exit !== exit) throw new ValidationError("Worker exit changed");
		this.requireRecovery();
		if (d.exit === undefined)
			await this.change(row, {
				renderedAgentJson: { ...d, exit },
				agentEndedAt: new Date().toISOString(),
			});
		// A durable intent may outlive the proof used to record it. Recheck
		// before releasing the push permission, including on an idempotent retry.
		this.requireRecovery();
		return {
			intent: {
				version: 1,
				attemptId: d.attempt,
				branch: row.branch,
				baseBranch: "main",
				push: exit === 0,
				artifacts: [],
				commit: [],
			},
		};
	}
	async result(row: RunRow, d: Descriptor, body: unknown) {
		const envelope = parseFinalizeResultEnvelope(body);
		if (envelope.attemptId !== d.attempt) throw new ValidationError("Stale result");
		const ok = d.exit === 0 && success(envelope.result, row.branch);
		// A nonzero worker exit deliberately skips the push. Only an authorized push can fail.
		const failure = d.exit === 0 ? "finalize_failed" : "crashed";
		await this.change(row, {
			renderedAgentJson: { ...d, accepted: true },
			state: ok ? "succeeded" : "failed",
			endedAt: new Date().toISOString(),
			failureReason: ok ? null : failure,
			commitsAhead: ok ? 1 : null,
		});
		await this.history.record("worker.result", { accepted: true, success: ok }, true);
		return { outcome: "accepted" };
	}
}
