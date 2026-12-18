import { createHmac } from "node:crypto";
import type { V1Pod } from "@kubernetes/client-node";
import { StateTransitionError } from "../../core/errors.ts";
import { isId } from "../../core/ids.ts";
import { REMOTE_WORKER } from "../../db/repos/runs-remote.ts";
import type { RunRow } from "../../db/schema.ts";
import { createHmacRunTokenMinter, verifyRunScopedToken } from "../../runs/spawn/run-token.ts";
import { podNameForRun } from "../k8s/pod-name.ts";
import { branchFor, namespace } from "./pod.ts";
import { binding, type RemoteConfig } from "./profile.ts";

export interface Descriptor {
	profile: string;
	attempt: string;
	uid?: string;
	exit?: number;
	accepted?: boolean;
}

export function descriptor(row: RunRow) {
	return row.renderedAgentJson as Descriptor;
}

export class WorkerIdentity {
	constructor(private readonly config: RemoteConfig) {}
	private get id() {
		return this.config.contract.runId;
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
