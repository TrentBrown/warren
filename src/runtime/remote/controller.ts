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
import { workerPod } from "./pod.ts";
import type { ActiveConfig } from "./profile.ts";
import { WorkerQueue } from "./queue.ts";
import { WorkerRefusal } from "./refusal.ts";
import type { RelayGate } from "./relay/gate.ts";
import { SubmissionWithheld } from "./relay/worker-api.ts";

export class RemoteWorker {
	readonly id: string;
	private readonly identity: WorkerIdentity;
	private readonly history: WorkerHistory;
	private readonly refusal: WorkerRefusal;
	private readonly finalization: WorkerFinalization;
	private readonly operations = new WorkerQueue();
	constructor(
		private readonly config: ActiveConfig,
		private readonly repos: Repos,
		broker: RunEventBroker,
		private readonly api: WorkerApi,
		stream?: LifecycleStreamBroker,
		private readonly gate?: RelayGate,
	) {
		if ("mode" in config ? config.mode !== "relay-worker" || !gate : !!gate)
			throw new ValidationError("A direct worker profile or isolated worker gate is required");
		this.identity = new WorkerIdentity(config);
		this.id = this.identity.id;
		this.history = new WorkerHistory(this.id, repos, broker, stream);
		const change = this.change.bind(this);
		const check = () => this.gate?.requireRecovery();
		this.finalization = new WorkerFinalization(this.history, change, check);
		this.refusal = new WorkerRefusal(api, this.history, change);
	}
	get viaRelay() {
		return !!this.gate;
	}
	snapshot() {
		if (!this.gate) return this.identity.snapshot(this.repos.runs);
		return this.operations.run(() => this.identity.snapshot(this.repos.runs, this.gate));
	}
	async availableId() {
		return (await this.snapshot()).remoteFixture;
	}
	async status() {
		return (await this.snapshot()).relay;
	}
	drain() {
		return this.operations.drain();
	}
	dispatch(id: unknown) {
		return this.operations.run(async () => {
			const { runs } = this.repos;
			const { row, inserted } = await this.identity.reserve(runs, id, this.gate);
			if (!inserted) return row;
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
				const withheld = error instanceof SubmissionWithheld || error instanceof ValidationError;
				await this.history.record("worker.phase", {
					phase: withheld ? "submission withheld" : "submission uncertain",
				});
			}
			return runs.require(row.id);
		});
	}
	private async change(row: RunRow, patch: Parameters<Repos["runs"]["remoteChange"]>[1]) {
		if (patch.reapedAt) this.gate?.requireRecovery();
		const next = await this.repos.runs.remoteChange(row, patch);
		if (!next) throw new StateTransitionError("Worker state changed");
		if (next.state !== row.state || next.reapedAt !== row.reapedAt) this.history.notify(next);
		return next;
	}
	private async pin(row: RunRow, pod: V1Pod) {
		const { phase, changed, started, next } = this.identity.observation(row, pod);
		// Preserve verified identity and exit on interruption, without granting a state transition.
		const current = this.gate?.canRecover() ?? true;
		const pinned = changed
			? await this.change(row, {
					renderedAgentJson: next,
					...(started && current ? { state: "running", startedAt: new Date().toISOString() } : {}),
				})
			: row;
		if (!current) throw new StateTransitionError("Worker inspection interrupted");
		await this.history.record("worker.phase", { phase });
		return pinned;
	}
	async cancel(id: string) {
		return this.operations.run(async () => {
			if (id !== this.id) throw new StateTransitionError("Restore the matching remote profile");
			let row = this.identity.check(await this.repos.runs.require(id));
			// Honor a confirmed pod exit even if cancel beats the next scheduled poll.
			if (!isTerminalRunState(row.state)) {
				await this.observe(row);
				row = this.identity.check(await this.repos.runs.require(id));
			}
			const alreadyTerminal = isTerminalRunState(row.state);
			if (!alreadyTerminal) this.identity.assertCancellable(row);
			const updated = alreadyTerminal
				? row
				: await this.change(row, { state: "cancelled", endedAt: new Date().toISOString() });
			if (!alreadyTerminal) await this.history.record("cancel.requested", { backend: "k8s" }, true);
			if (!alreadyTerminal) await this.observe(updated);
			return { state: updated.state, alreadyTerminal, sandboxRun: null };
		});
	}
	tick() {
		return this.operations.run(async () => {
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
	private async sample() {
		await this.history.sample(this.api);
		this.gate?.requireRecovery();
	}
	private async reconcile(row: RunRow, pod: V1Pod) {
		const phase = pod.status?.phase;
		const ended = phase === "Succeeded" || phase === "Failed";
		if (!isTerminalRunState(row.state) && (phase === "Running" || ended)) await this.sample();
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
		return this.operations.run(async () => {
			const row = await this.liveWorker(token, route === "inbox");
			this.gate?.requireRecovery();
			if (route === "inbox") {
				this.gate?.returned();
				return { messages: [] };
			}
			const d = descriptor(row);
			if (route === "finalize-intent" && exit !== undefined) {
				const reply = await this.finalization.intent(row, d, exit);
				this.gate?.returned();
				return reply;
			}
			if (route !== "finalize-result" || d.exit === undefined)
				throw new ValidationError("Missing worker intent");
			// Final samples must be durable before stream readers see terminal state.
			await this.sample();
			const reply = await this.finalization.result(row, d, body);
			this.gate?.returned();
			return reply;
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
