import { createHmac } from "node:crypto";
import type { V1Pod } from "@kubernetes/client-node";
import { StateTransitionError, ValidationError } from "../../core/errors.ts";
import { generateId, isId } from "../../core/ids.ts";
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
	async status(runs: Repos["runs"], gate?: RelayGate) {
		const pending = await runs.pendingWorker();
		if (!gate)
			return basicReport(
				"direct",
				!!pending,
				!(await runs.get(this.id)) && !!(await this.availableId(runs)),
			);
		return gate.report(!!pending, !!(await runs.get(this.id)));
	}
	async availableId(runs: Repos["runs"]) {
		try {
			await this.admission(runs, this.id);
			return this.id;
		} catch (error) {
			if (error instanceof StateTransitionError || error instanceof ValidationError)
				return undefined;
			throw error;
		}
	}
	// A matching replay does not start a second pod. A new grant must wait
	// for confirmed removal or a verified refusal, even if the old row is terminal.
	async admission(runs: Repos["runs"], requested: unknown) {
		if (
			this.config.admit !== true ||
			requested !== this.id ||
			this.config.contract.runId !== this.id
		)
			throw new ValidationError("Remote dispatch is locked or the grant changed");
		const pending = await runs.pendingWorker();
		const prior = pending?.id === this.id ? pending : await runs.get(this.id);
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
