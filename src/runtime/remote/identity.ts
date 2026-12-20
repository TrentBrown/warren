import { createHmac } from "node:crypto";
import type { V1Pod } from "@kubernetes/client-node";
import { StateTransitionError, ValidationError } from "../../core/errors.ts";
import { generateId, isId } from "../../core/ids.ts";
import { isTerminalRunState } from "../../core/wire.ts";
import type { Repos } from "../../db/repos/index.ts";
import { REMOTE_WORKER } from "../../db/repos/runs-remote.ts";
import type { RunRow } from "../../db/schema.ts";
import { createHmacRunTokenMinter, verifyRunScopedToken } from "../../runs/spawn/run-token.ts";
import { podNameForRun } from "../k8s/pod-name.ts";
import { branchFor, namespace } from "./pod.ts";
import { binding, type ControllerConfig } from "./profile.ts";

import { basicReport, type RelayGate } from "./relay/evidence.ts";

export interface Descriptor {
	profile: string;
	attempt: string;
	uid?: string;
	observedExit?: "Failed" | "Succeeded";
	refusal?: "Forbidden" | "Invalid";
	exit?: number;
	accepted?: boolean;
}

export function descriptor(row: RunRow) {
	return row.renderedAgentJson as Descriptor;
}

export class WorkerIdentity {
	readonly id: string;
	constructor(private readonly config: ControllerConfig) {
		this.id = config.contract.runId;
	}
	newDescriptor(): Descriptor {
		return { profile: binding(this.config), attempt: generateId("finalizeAttempt") };
	}
	check(row: RunRow) {
		if (
			row.workerId !== REMOTE_WORKER ||
			row.id !== this.id ||
			descriptor(row)?.profile !== binding(this.config) ||
			!isId("finalizeAttempt", descriptor(row).attempt) ||
			row.branch !== branchFor(this.id) ||
			row.baseCommit !== this.config.contract.base
		)
			throw new StateTransitionError("Remote worker binding unavailable");
		return row;
	}
	async reserve(runs: Repos["runs"], requested: unknown, gate?: RelayGate) {
		const prior = await this.admission(runs, requested);
		if (prior) {
			if (gate) throw new ValidationError("Remote grant already consumed");
			return { row: prior, inserted: false };
		}
		gate?.deadline();
		const row = await runs.create({
			id: this.id,
			agentName: "warren-synthetic",
			projectId: null,
			workerId: REMOTE_WORKER,
			trigger: "manual",
			prompt: "Disposable Kubernetes fixture",
			branch: branchFor(this.id),
			baseCommit: this.config.contract.base,
			renderedAgentJson: this.newDescriptor(),
		});
		return { row, inserted: true };
	}
	private callbackWindow(row: RunRow | null) {
		if (!row || !descriptor(row)?.uid || descriptor(row).refusal) return;
		try {
			const since = this.check(row).createdAt;
			if (since === null || !Number.isSafeInteger(since) || since <= 0) return;
			if (isTerminalRunState(row.state) && !row.endedAt) return;
			// A final callback may share the millisecond that closed the run.
			const end = row.endedAt === null ? Infinity : Date.parse(row.endedAt);
			const removed = row.reapedAt === null ? Infinity : Date.parse(row.reapedAt);
			const through = Math.min(end, removed);
			return through >= since ? { since, through } : undefined;
		} catch (error) {
			if (!(error instanceof StateTransitionError)) throw error;
			return undefined;
		}
	}
	// Project permission and the optional replay link from the same decision.
	// A matching row can appear between the first lookup and admission.
	async snapshot(runs: Repos["runs"], gate?: RelayGate) {
		if (gate) {
			const pending = await runs.pendingWorker();
			const row = await runs.get(this.id);
			const relay = gate.report(!!pending, !!row, this.callbackWindow(row));
			return { relay, remoteFixture: relay.dispatch.allowed ? this.id : undefined };
		}
		const existing = await runs.get(this.id);
		const pending = await runs.pendingWorker();
		try {
			// Recheck a miss in case the worker was both created and reaped.
			const replay = await this.admission(runs, this.id, { pending, existing });
			const relay = basicReport("direct", !!pending, !replay);
			return { relay, remoteFixture: this.id };
		} catch (error) {
			if (!(error instanceof StateTransitionError || error instanceof ValidationError)) throw error;
			return { relay: basicReport("direct", !!pending), remoteFixture: undefined };
		}
	}
	// A matching replay does not start a second pod. A new grant must wait
	// for confirmed removal or a verified refusal, even if the old row is terminal.
	private async admission(
		runs: Repos["runs"],
		requested: unknown,
		observed?: { pending: RunRow | undefined; existing: RunRow | null },
	) {
		if (
			this.config.admit !== true ||
			requested !== this.id ||
			this.config.contract.runId !== this.id
		)
			throw new ValidationError("Remote dispatch is locked or the grant changed");
		const pending = observed ? observed.pending : await runs.pendingWorker();
		const prior =
			pending?.id === this.id ? pending : (observed?.existing ?? (await runs.get(this.id)));
		if (prior) return this.check(prior);
		if (pending) throw new StateTransitionError("Reconcile the previous remote run first");
		return undefined;
	}
	private secret(row: RunRow) {
		const d = descriptor(row);
		return createHmac("sha256", this.config.signingKey)
			.update(`${d.profile}.${d.attempt}`)
			.digest("hex");
	}
	token(row: RunRow) {
		return createHmacRunTokenMinter(this.secret(row)).mint(this.id);
	}
	authenticated(row: RunRow, token: string) {
		return verifyRunScopedToken(token, this.secret(row)) === this.id;
	}
	assertCancellable(row: RunRow) {
		const d = descriptor(row);
		if (d.observedExit)
			throw new StateTransitionError(
				"Pod exit observed. Restore evidence and reconcile before cleanup.",
			);
		if (d.exit === 0)
			throw new StateTransitionError(
				"Fixture push intent recorded. Reconcile finalization before cleanup.",
			);
	}
	observation(row: RunRow, pod: V1Pod) {
		const uid = this.verifyPod(row, pod);
		const phase = pod.status?.phase;
		const d = descriptor(row);
		if (d.observedExit && d.observedExit !== phase)
			throw new StateTransitionError("Pod exit changed");
		const ended = phase === "Failed" || phase === "Succeeded";
		const started = row.state === "queued" && phase === "Running";
		const changed = !d.uid || started || (ended && !d.observedExit);
		const next: Descriptor = { ...d, uid, ...(ended ? { observedExit: phase } : {}) };
		return {
			phase: ended || phase === "Running" || phase === "Pending" ? phase : "Unknown",
			changed,
			started,
			next,
		};
	}
	verifyPod(row: RunRow, pod: V1Pod) {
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
		return m.uid;
	}
}
