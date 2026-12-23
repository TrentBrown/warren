import { ValidationError } from "../../../core/errors.ts";
import {
	DIRECT_DISPATCH_GRANT_MS,
	type RelayReport,
	relayEvidenceUntil,
} from "../../../core/wire.ts";
import type { WorkerConfig } from "../profile.ts";
import { observeRelay, permission } from "./evidence.ts";
import { grantFor } from "./record.ts";

// The Pod may run for 600s. Keep a separate margin for startup and cleanup.
export const workerWindow = 720000;

export class RelayGate {
	private readonly started: number;
	private readonly memory = { lostAt: 0, cutoff: 0, failedAt: 0 };
	private verifiedAt = 0;
	private reserved?: number;
	constructor(
		private readonly config: WorkerConfig,
		private readonly now = Date.now,
	) {
		this.started = now();
	}
	failed() {
		this.memory.failedAt = Math.max(this.memory.failedAt, this.now());
	}
	lost() {
		this.memory.lostAt = Math.max(this.memory.lostAt, this.now());
	}
	returned() {
		this.verifiedAt = this.now();
	}
	private snapshot() {
		return observeRelay(this.config, this.started, this.now, this.memory, this.verifiedAt);
	}
	report(pending: boolean, consumed: boolean): RelayReport {
		const started = this.started;
		const grant = grantFor(this.config);
		const { paths, asOf } = this.snapshot();
		const until = relayEvidenceUntil(paths);
		const room = this.config.expiresAt - workerWindow;
		function decision() {
			if (pending) return permission("pending");
			if (consumed) return permission("consumed");
			if (until <= asOf) return permission("evidence");
			if (room <= asOf) return permission("window");
			if (
				!grant ||
				grant.issuedAt > asOf ||
				grant.issuedAt < started ||
				grant.until <= asOf ||
				grant.until - grant.issuedAt > DIRECT_DISPATCH_GRANT_MS
			)
				return permission("locked");
			return permission("workerOpen", Math.min(grant.until, room, until));
		}
		const loss = this.memory.cutoff;
		return {
			mode: "relay",
			asOf,
			paths,
			dispatch: decision(),
			...(loss ? { lastLossAt: loss } : {}),
		};
	}
	reserve() {
		this.reserved = this.allowedUntil();
	}
	private allowedUntil() {
		const until = this.report(false, false).dispatch.validUntil;
		if (!until) throw new ValidationError("Relay admission unavailable");
		return until;
	}
	deadline() {
		if (!this.reserved || this.now() >= this.reserved)
			throw new ValidationError("No active reservation");
		return Math.min(this.reserved, this.allowedUntil());
	}
	canRecover() {
		const { paths, asOf } = this.snapshot();
		return (
			this.config.expiresAt > asOf &&
			paths.every(
				(row) =>
					row.id === "cloud" ||
					row.id === "callback" ||
					row.id === "fixture" ||
					row.state === "healthy",
			)
		);
	}
	requireRecovery() {
		if (!this.canRecover()) throw new ValidationError("Requalify the relay before reconciliation");
	}
}
