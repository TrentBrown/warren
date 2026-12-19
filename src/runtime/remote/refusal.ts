import { StateTransitionError } from "../../core/errors.ts";
import type { Repos } from "../../db/repos/index.ts";
import type { RunRow } from "../../db/schema.ts";
import type { PodCreateRefused, WorkerApi } from "./client.ts";
import type { WorkerHistory } from "./history.ts";
import { descriptor } from "./identity.ts";

export class WorkerRefusal {
	constructor(
		private readonly api: WorkerApi,
		private readonly history: WorkerHistory,
		private readonly change: (
			row: RunRow,
			patch: Parameters<Repos["runs"]["remoteChange"]>[1],
		) => Promise<RunRow>,
	) {}
	// Commit the refusal before checking absence. Recovery after a restart
	// can repeat the GET, never the POST, even with admission locked.
	record(row: RunRow, error: PodCreateRefused) {
		return this.change(row, {
			state: "failed",
			failureReason: "spawn_failed",
			endedAt: new Date().toISOString(),
			renderedAgentJson: { ...descriptor(row), refusal: error.reason },
		});
	}
	async observe(row: RunRow) {
		const d = descriptor(row);
		if (
			(d.refusal !== "Forbidden" && d.refusal !== "Invalid") ||
			d.uid !== undefined ||
			row.state !== "failed" ||
			row.failureReason !== "spawn_failed"
		)
			throw new StateTransitionError("Conflicting pod refusal");
		// A conflicting pod is never ours to adopt or delete. Only a verified
		// named NotFound can clear this owner, including after a restart.
		const pod = await this.api.read();
		const phase = pod === null ? "creation refused" : "creation refused, pod present";
		await this.history.record("worker.phase", { phase });
		if (pod === null) await this.change(row, { reapedAt: new Date().toISOString() });
	}
}
