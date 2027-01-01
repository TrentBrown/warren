import { StateTransitionError, ValidationError } from "../../core/errors.ts";
import { isTerminalRunState } from "../../core/wire.ts";
import type { Repos } from "../../db/repos/index.ts";
import { REMOTE_WORKER } from "../../db/repos/runs-remote.ts";
import type { RunRow } from "../../db/schema.ts";
import type { RunEventBroker } from "../../runs/events.ts";
import type { LifecycleStreamBroker } from "../../runs/lifecycle-stream.ts";
import {
	type AssignmentProfile,
	assignmentKey,
	checkRequest,
	type Observation,
	observe,
} from "./assignment-link.ts";
import { WorkerHistory } from "./history.ts";
import { WorkerQueue } from "./queue.ts";

const CODEX_AGENT = "warren-codex";
interface RecordState {
	assignment: string;
	phase: string;
	generation?: string;
	commit?: string;
}

function receipt(row: RunRow) {
	return row.renderedAgentJson as RecordState;
}

function project(data: Observation) {
	if (data.account) return { phase: "Account check required", state: "running" } as const;
	if (data.phase === "complete")
		return { phase: `Delivered ${data.commit}`, state: "succeeded" } as const;
	if (data.phase === "cancelled" || data.phase === "failed")
		return { phase: data.phase, state: data.phase } as const;
	if (data.phase === "cleanup-required")
		return { phase: "Cleanup pending", state: "running" } as const;
	if (data.stop) return { phase: "Stopping", state: "running" } as const;
	return { phase: data.phase, state: data.phase === "accepted" ? "queued" : "running" } as const;
}

function transition(row: RunRow, data: Observation | null) {
	const old = receipt(row);
	if (old.generation && old.generation !== data?.generation) data = null;
	if (data?.phase === "pending") data = null;
	const { phase, state } = data
		? project(data)
		: { phase: "Unconfirmed, check controller", state: row.state };
	const next: RecordState = { ...old, phase };
	if (data?.generation) next.generation = data.generation;
	if (data?.commit) next.commit = data.commit;
	return { old, next, state, phase };
}
export class Assignment {
	private queue = new WorkerQueue();
	private history: WorkerHistory;
	private key: string;
	constructor(
		private profile: AssignmentProfile,
		private repos: Repos,
		broker: RunEventBroker,
		stream?: LifecycleStreamBroker,
	) {
		this.key = assignmentKey(profile);
		this.history = new WorkerHistory(profile.runId, repos, broker, stream);
	}
	matches(row: RunRow) {
		const p = this.profile;
		return !(
			row.id !== p.runId ||
			row.workerId !== REMOTE_WORKER ||
			row.agentName !== CODEX_AGENT ||
			row.baseCommit !== p.base ||
			row.branch !== `refs/heads/warren/${p.job}` ||
			receipt(row)?.assignment !== this.key
		);
	}
	private verify(row: RunRow) {
		if (!this.matches(row)) throw new StateTransitionError("Restore matching Codex assignment");
		return row;
	}
	dispatch(body: unknown) {
		checkRequest(this.profile, body);
		return this.queue.run(async () => {
			const { runId, job, base } = this.profile;
			const { runs } = this.repos;
			const current = await runs.get(runId);
			if (current) return this.verify(current);
			if (await runs.pendingWorker()) throw new StateTransitionError("Remote worker pending");
			const ready = await observe(this.profile, "inspect").catch(() => null);
			if (ready?.phase !== "pending" || ready.stop || ready.generation)
				throw new ValidationError("Controller unavailable");
			const row = await runs.create({
				id: runId,
				agentName: CODEX_AGENT,
				projectId: null,
				workerId: REMOTE_WORKER,
				trigger: "manual",
				prompt: "Supervised Codex assignment on Kubernetes",
				provider: "openai",
				costBasis: "subscription_estimate",
				branch: `refs/heads/warren/${job}`,
				baseCommit: base,
				renderedAgentJson: { assignment: this.key, phase: "Submitting" },
			});
			this.history.notify(row);
			// Only this insert winner can signal the prepared controller. A crash
			// here requires manual reconciliation, even if the host still says pending.
			return this.refresh(row, "start");
		});
	}
	cancel(id: string) {
		return this.queue.run(async () => {
			const row = this.verify(await this.repos.runs.require(id));
			if (isTerminalRunState(row.state))
				return { state: row.state, alreadyTerminal: true, sandboxRun: null };
			const data = await observe(this.profile, "cancel").catch(() => null);
			if (!data?.stop)
				throw new StateTransitionError("Cancellation unconfirmed. Check assignment status");
			const updated = await this.write(row, data);
			return { state: updated.state, alreadyTerminal: false, sandboxRun: null };
		});
	}
	tick() {
		return this.queue.run(async () => {
			const row = await this.repos.runs.get(this.profile.runId);
			if (row && !row.reapedAt) await this.refresh(this.verify(row), "inspect");
		});
	}
	drain() {
		return this.queue.drain();
	}

	private async refresh(row: RunRow, op: "start" | "inspect") {
		const data = await observe(this.profile, op).catch(() => null);
		return this.write(row, data);
	}
	private async write(row: RunRow, data: Observation | null) {
		const { old, next, state, phase } = transition(row, data);
		if (
			state === row.state &&
			old.phase === phase &&
			old.generation === next.generation &&
			old.commit === next.commit
		)
			return row;
		const now = new Date().toISOString();
		const updated = await this.repos.runs.remoteChange(row, {
			renderedAgentJson: next,
			state,
			...(state !== "queued" && !row.startedAt ? { startedAt: now } : {}),
			...(isTerminalRunState(state) ? { endedAt: now, reapedAt: now } : {}),
			...(state === "failed" ? { failureReason: "finalize_failed" } : {}),
			...(next.commit ? { commitsAhead: next.commit === row.baseCommit ? 0 : 1 } : {}),
		});
		if (!updated) throw new StateTransitionError("Assignment changed");
		this.history.notify(updated);
		await this.history.record("worker.phase", { phase });
		return updated;
	}
}

export function watchAssignment(assignment: Assignment) {
	let pending = false;
	function tick() {
		if (pending) return;
		pending = true;
		void assignment
			.tick()
			.catch(() => console.warn("Codex observation held"))
			.finally(() => {
				pending = false;
			});
	}
	tick();
	const timer = setInterval(tick, 1000);
	return {
		stop() {
			clearInterval(timer);
			return assignment.drain();
		},
	};
}
