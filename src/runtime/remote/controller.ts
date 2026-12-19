import type { V1Pod } from "@kubernetes/client-node";
import { StateTransitionError, ValidationError } from "../../core/errors.ts";
import { isTerminalRunState } from "../../core/wire.ts";
import type { Repos } from "../../db/repos/index.ts";
import { REMOTE_WORKER } from "../../db/repos/runs-remote.ts";
import type { RunRow } from "../../db/schema.ts";
import type { RunEventBroker } from "../../runs/events.ts";
import type { LifecycleStreamBroker } from "../../runs/lifecycle-stream.ts";
import { PodCreateRefused, type WorkerApi } from "./client.ts";
import { WorkerFinalization } from "./finalization.ts";
import { WorkerHistory } from "./history.ts";
import { descriptor, WorkerIdentity } from "./identity.ts";
import { branchFor, workerPod } from "./pod.ts";
import type { ControllerConfig } from "./profile.ts";
import { WorkerRefusal } from "./refusal.ts";
import { basicReport, RelayGate } from "./relay/evidence.ts";

export class RemoteWorker {
	readonly id: string;
	private readonly identity: WorkerIdentity;
	private readonly history: WorkerHistory;
	private readonly refusal: WorkerRefusal;
	private readonly finalization: WorkerFinalization;
	private tail: Promise<unknown> = Promise.resolve();
	constructor(
		private readonly config: ControllerConfig,
		private readonly repos: Repos,
		broker: RunEventBroker,
		private readonly api: WorkerApi,
		stream?: LifecycleStreamBroker,
		private readonly gate = "mode" in config ? new RelayGate(config) : undefined,
	) {
		this.identity = new WorkerIdentity(config);
		this.id = this.identity.id;
		this.history = new WorkerHistory(this.id, repos, broker, stream);
		const change = this.change.bind(this);
		this.finalization = new WorkerFinalization(this.history, change);
		this.refusal = new WorkerRefusal(api, this.history, change);
	}
	availableId() {
		if (!this.gate) return this.identity.availableId(this.repos.runs);
		return this.status().then((v) => (v.dispatch.allowed ? this.id : undefined));
	}
	async status() {
		const runs = this.repos.runs;
		const pending = await runs.pendingWorker();
		if (!this.gate)
			return basicReport(
				"direct",
				!!pending,
				!(await runs.get(this.id)) && !!(await this.identity.availableId(runs)),
			);
		return this.gate.report(!!pending, !!(await runs.get(this.id)));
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
	dispatch(id: unknown) {
		return this.queue(async () => {
			const { runs } = this.repos;
			const prior = await this.identity.admission(runs, id);
			if (this.gate) {
				if (prior) throw new ValidationError("Remote grant already consumed");
				this.gate.deadline();
			}
			if (prior) return prior;
			const row = await runs.create({
				id: this.id,
				agentName: "warren-synthetic",
				projectId: null,
				workerId: REMOTE_WORKER,
				trigger: "manual",
				prompt: "Disposable Kubernetes fixture",
				branch: branchFor(this.id),
				baseCommit: this.config.contract.base,
				renderedAgentJson: this.identity.newDescriptor(),
			});
			this.history.notify(row);
			// Only the successful inserter submits. Even a lost response consumes the grant.
			try {
				this.gate?.deadline();
				const pod = await this.api.create(
					workerPod(this.config.contract, this.identity.token(row)),
				);
				return await this.pin(row, pod);
			} catch (error) {
				if (error instanceof PodCreateRefused) {
					const failed = await this.refusal.record(row, error);
					await this.observe(failed);
					return runs.require(row.id);
				}
				await this.history.record("worker.phase", { phase: "submission uncertain" });
			}
			return row;
		});
	}
	private async change(row: RunRow, patch: Parameters<Repos["runs"]["remoteChange"]>[1]) {
		const next = await this.repos.runs.remoteChange(row, patch);
		if (!next) throw new StateTransitionError("Worker state changed");
		if (next.state !== row.state || next.reapedAt !== row.reapedAt) this.history.notify(next);
		return next;
	}
	private async pin(row: RunRow, pod: V1Pod) {
		const uid = this.identity.verifyPod(row, pod);
		const phase = pod.status?.phase;
		const known =
			phase === "Running" || phase === "Pending" || phase === "Succeeded" || phase === "Failed";
		await this.history.record("worker.phase", { phase: known ? phase : "Unknown" });
		const d = descriptor(row);
		const started = row.state === "queued" && pod.status?.phase === "Running";
		if (d.uid && !started) return row;
		return this.change(row, {
			renderedAgentJson: { ...d, uid },
			...(started ? { state: "running", startedAt: new Date().toISOString() } : {}),
		});
	}
	async cancel(id: string) {
		return this.queue(async () => {
			if (id !== this.id) throw new StateTransitionError("Restore the matching remote profile");
			let row = this.identity.check(await this.repos.runs.require(id));
			// Honor a confirmed pod exit even if cancel beats the next scheduled poll.
			if (!isTerminalRunState(row.state)) {
				await this.observe(row);
				row = this.identity.check(await this.repos.runs.require(id));
			}
			const alreadyTerminal = isTerminalRunState(row.state);
			if (!alreadyTerminal && descriptor(row).exit === 0)
				throw new StateTransitionError(
					"Fixture push authorized. Reconcile finalization before cleanup.",
				);
			const updated = alreadyTerminal
				? row
				: await this.change(row, { state: "cancelled", endedAt: new Date().toISOString() });
			if (!alreadyTerminal) await this.history.record("cancel.requested", { backend: "k8s" }, true);
			if (!alreadyTerminal) await this.observe(updated);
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
			this.identity.check(row);
			this.gate?.requireRecovery();
			if (descriptor(row).refusal) return await this.refusal.observe(row);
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
		if (!isTerminalRunState(row.state) && (phase === "Running" || ended))
			await this.history.sample(this.api);
		if (ended && !isTerminalRunState(row.state)) {
			await this.change(row, {
				state: "failed",
				failureReason: "finalize_unposted",
				endedAt: new Date().toISOString(),
			});
		}
		if ((ended || isTerminalRunState(row.state)) && !pod.metadata?.deletionTimestamp) {
			const uid = descriptor(row).uid;
			if (uid)
				await this.api
					.remove(uid)
					.catch(() => this.history.record("worker.cleanup", { state: "delete pending" }, true));
		}
	}
	callback(token: string, route: string, exit?: number, body?: unknown) {
		return this.queue(async () => {
			const row = await this.liveWorker(token, route === "inbox");
			if (route === "inbox") return { messages: [] };
			const d = descriptor(row);
			if (route === "finalize-intent" && exit !== undefined)
				return this.finalization.intent(row, d, exit);
			if (route !== "finalize-result" || d.exit === undefined)
				throw new ValidationError("Missing worker intent");
			// Final samples must be durable before stream readers see terminal state.
			await this.history.sample(this.api);
			return this.finalization.result(row, d, body);
		});
	}
	private async liveWorker(token: string, inbox: boolean) {
		const row = this.identity.check(await this.repos.runs.require(this.id));
		if (isTerminalRunState(row.state) || !this.identity.authenticated(row, token))
			throw new ValidationError("Invalid worker");
		this.gate?.requireRecovery();
		const pod = await this.api.read();
		if (
			!pod ||
			pod.metadata?.deletionTimestamp ||
			(pod.status?.phase !== "Running" && !(inbox && pod.status?.phase === "Pending"))
		)
			throw new ValidationError("Worker unavailable");
		return this.pin(row, pod);
	}
}
