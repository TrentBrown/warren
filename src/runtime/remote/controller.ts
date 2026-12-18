import { createHmac } from "node:crypto";
import type { V1Pod } from "@kubernetes/client-node";
import { StateTransitionError, ValidationError } from "../../core/errors.ts";
import { generateId } from "../../core/ids.ts";
import { isTerminalRunState } from "../../core/wire.ts";
import type { Repos } from "../../db/repos/index.ts";
import { REMOTE_WORKER } from "../../db/repos/runs-remote.ts";
import type { RunRow } from "../../db/schema.ts";
import type { RunEventBroker } from "../../runs/events.ts";
import { createHmacRunTokenMinter, verifyRunScopedToken } from "../../runs/spawn/run-token.ts";
import { parseFinalizeResultEnvelope } from "../k8s/finalize-wire.ts";
import { podNameForRun } from "../k8s/pod-name.ts";
import type { WorkerApi } from "./client.ts";
import { WorkerHistory } from "./history.ts";
import { branchFor, namespace, workerPod } from "./pod.ts";
import { binding, type RemoteConfig } from "./profile.ts";

interface Descriptor {
	profile: string;
	attempt: string;
	uid?: string;
	exit?: number;
	accepted?: boolean;
}

function descriptor(row: RunRow) {
	return row.renderedAgentJson as Descriptor;
}

function success(
	value: ReturnType<typeof parseFinalizeResultEnvelope>["result"],
	branch: string | null,
) {
	return (
		value.pushed &&
		!value.emptyPush &&
		!value.dirty &&
		value.commitsAhead === 1 &&
		value.prBranch === branch &&
		!value.delivery &&
		!value.stages.some((s) => s.status === "failed") &&
		["branch_push", "commits_ahead"].every((stage) =>
			value.stages.some((s) => s.stage === stage && s.status === "ok"),
		)
	);
}

export class RemoteWorker {
	readonly id: string;
	private readonly history: WorkerHistory;
	private tail: Promise<unknown> = Promise.resolve();
	constructor(
		private readonly config: RemoteConfig,
		private readonly repos: Repos,
		broker: RunEventBroker,
		private readonly api: WorkerApi,
	) {
		this.id = config.contract.runId;
		this.history = new WorkerHistory(this.id, repos, broker);
	}
	get available() {
		return this.config.admit === true;
	}
	// One server writer. Serialize observations and callbacks for this grant,
	// with a DB compare-and-set as the final arbiter of every transition.
	private queue<T>(fn: () => Promise<T>) {
		const next = this.tail.then(fn, fn);
		this.tail = next.catch(() => {});
		return next;
	}
	drain() {
		return this.tail;
	}
	private check(row: RunRow) {
		if (
			row.workerId !== REMOTE_WORKER ||
			row.id !== this.id ||
			descriptor(row)?.profile !== binding(this.config) ||
			!descriptor(row).attempt
		)
			throw new StateTransitionError("Remote worker binding unavailable");
		return row;
	}
	private secret(row: RunRow) {
		const d = descriptor(row);
		return createHmac("sha256", this.config.signingKey)
			.update(`${d.profile}.${d.attempt}`)
			.digest("hex");
	}
	private token(row: RunRow) {
		return createHmacRunTokenMinter(this.secret(row)).mint(this.id);
	}
	dispatch(id: unknown) {
		return this.queue(async () => {
			if (!this.available || id !== this.id)
				throw new ValidationError("Remote dispatch is locked or the grant changed");
			const { runs } = this.repos;
			const prior = await runs.get(this.id);
			if (prior) return this.check(prior);
			if (await runs.pendingWorker())
				throw new StateTransitionError("Reconcile the previous remote run first");
			const row = await runs.create({
				id: this.id,
				agentName: "warren-synthetic",
				projectId: null,
				workerId: REMOTE_WORKER,
				trigger: "manual",
				prompt: "Disposable Kubernetes fixture",
				branch: branchFor(this.id),
				baseCommit: this.config.contract.base,
				renderedAgentJson: {
					profile: binding(this.config),
					attempt: generateId("finalizeAttempt"),
				} satisfies Descriptor,
			});
			// Only the successful inserter submits. Even a lost response consumes the grant.
			try {
				const pod = await this.api.create(workerPod(this.config.contract, this.token(row)));
				return await this.pin(row, pod);
			} catch {
				await this.history.record("worker.phase", { phase: "submission uncertain" });
			}
			return row;
		});
	}
	private async change(row: RunRow, patch: Parameters<Repos["runs"]["remoteChange"]>[1]) {
		const next = await this.repos.runs.remoteChange(row, patch);
		if (!next) throw new StateTransitionError("Worker state changed");
		return next;
	}
	private async pin(row: RunRow, pod: V1Pod) {
		const m = pod.metadata;
		const d = descriptor(row);
		const agent = pod.spec?.containers[0];
		const bearer = agent?.env?.find((e) => e.name === "WARREN_API_TOKEN")?.value;
		if (
			!m?.uid ||
			m.namespace !== namespace ||
			m.name !== podNameForRun(this.id) ||
			m.labels?.["warren.io/run-id"] !== this.id ||
			(d.uid && d.uid !== m.uid) ||
			agent?.image !== this.config.contract.worker ||
			bearer !== this.token(row)
		)
			throw new StateTransitionError("Worker identity mismatch");
		if (d.uid) return row;
		return this.change(row, {
			renderedAgentJson: { ...d, uid: m.uid },
			...(row.state === "queued" ? { state: "running", startedAt: new Date().toISOString() } : {}),
		});
	}
	async cancel(id: string) {
		return this.queue(async () => {
			if (id !== this.id) throw new StateTransitionError("Restore the matching remote profile");
			const row = this.check(await this.repos.runs.require(id));
			const alreadyTerminal = isTerminalRunState(row.state);
			if (!alreadyTerminal && descriptor(row).exit === 0)
				throw new StateTransitionError(
					"Fixture push authorized. Reconcile finalization before cleanup.",
				);
			const updated = alreadyTerminal
				? row
				: await this.change(row, { state: "cancelled", endedAt: new Date().toISOString() });
			if (!alreadyTerminal) await this.history.record("cancel.requested", { backend: "k8s" }, true);
			await this.observe(updated);
			return { state: updated.state, alreadyTerminal, sandboxRun: null };
		});
	}
	tick() {
		return this.queue(async () => {
			const row = await this.repos.runs.get(this.id);
			if (row && !row.reapedAt) await this.observe(row);
		});
	}
	private async observe(row: RunRow) {
		if (row.reapedAt) return;
		try {
			this.check(row);
			const pod = await this.api.read();
			if (!pod) {
				if (descriptor(row).uid && isTerminalRunState(row.state)) {
					await this.history.record("worker.phase", { phase: "removed" });
					await this.change(row, { reapedAt: new Date().toISOString() });
				} else await this.history.record("worker.phase", { phase: "missing, investigate" });
				return;
			}
			await this.reconcile(await this.pin(row, pod), pod);
		} catch {
			if (row.workerId === REMOTE_WORKER)
				await this.history.record("worker.phase", { phase: "unavailable or identity mismatch" });
		}
	}
	private async reconcile(row: RunRow, pod: V1Pod) {
		const phase = pod.status?.phase;
		const ended = phase === "Succeeded" || phase === "Failed";
		const known = ended || phase === "Running" || phase === "Pending";
		await this.history.record("worker.phase", { phase: known ? phase : "Unknown" });
		if (phase === "Running" || ended) await this.history.sample(this.api);
		if (ended && !isTerminalRunState(row.state)) {
			await this.change(row, {
				state: "failed",
				failureReason: "finalize_unposted",
				endedAt: new Date().toISOString(),
			});
		}
		if ((ended || isTerminalRunState(row.state)) && !pod.metadata?.deletionTimestamp) {
			const uid = descriptor(row).uid;
			if (uid) await this.api.remove(uid);
		}
	}
	callback(token: string, route: string, exit?: number, body?: unknown) {
		return this.queue(async () => {
			const row = await this.liveWorker(token);
			if (route === "inbox") return { messages: [] };
			const d = descriptor(row);
			if (route === "finalize-intent" && exit !== undefined) return this.intent(row, d, exit);
			if (route !== "finalize-result" || d.exit === undefined)
				throw new ValidationError("Missing worker intent");
			return this.result(row, d, body);
		});
	}
	private async liveWorker(token: string) {
		let row = this.check(await this.repos.runs.require(this.id));
		if (isTerminalRunState(row.state) || verifyRunScopedToken(token, this.secret(row)) !== this.id)
			throw new ValidationError("Invalid worker");
		const pod = await this.api.read();
		if (
			!pod ||
			pod.metadata?.deletionTimestamp ||
			["Failed", "Succeeded"].includes(pod.status?.phase ?? "")
		)
			throw new ValidationError("Worker unavailable");
		row = await this.pin(row, pod);
		return row;
	}
	private async intent(row: RunRow, d: Descriptor, exit: number) {
		if (!Number.isInteger(exit) || exit < 0 || exit > 255)
			throw new ValidationError("Invalid worker exit");
		if (d.exit !== undefined && d.exit !== exit) throw new ValidationError("Worker exit changed");
		if (d.exit === undefined)
			await this.change(row, {
				renderedAgentJson: { ...d, exit },
				agentEndedAt: new Date().toISOString(),
			});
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
	private async result(row: RunRow, d: Descriptor, body: unknown) {
		const envelope = parseFinalizeResultEnvelope(body);
		if (envelope.attemptId !== d.attempt) throw new ValidationError("Stale result");
		const ok = d.exit === 0 && success(envelope.result, row.branch);
		await this.change(row, {
			renderedAgentJson: { ...d, accepted: true },
			state: ok ? "succeeded" : "failed",
			endedAt: new Date().toISOString(),
			failureReason: ok ? null : "finalize_failed",
			commitsAhead: ok ? 1 : null,
		});
		await this.history.record("worker.result", { accepted: true, success: ok }, true);
		return { outcome: "accepted" };
	}
}
