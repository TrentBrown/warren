/**
 * Operator authorization of a governed run's delivery
 * (docs/design/governed-delivery.md).
 *
 * `POST /runs/:id/delivery-authorization` binds exactly one commit to the
 * run's pinned branch, and `DELETE` revokes the binding. Both calls bind only
 * while the agent is live. The row write is one guarded UPDATE
 * (`runs-delivery.ts`) that reap's `agent_ended_at` stamp serializes against,
 * so reap either sees the authorization or the caller gets a 409. An
 * authorization is never stored and then ignored.
 *
 * The route's `dispatch` policy keeps run-scoped callback tokens out: they
 * are pinned to their callback route patterns. An agent therefore cannot
 * authorize its own delivery.
 */

import { NotFoundError, StateTransitionError, ValidationError } from "../core/errors.ts";
import { isRunDeliveryCommitSha, isTerminalRunState } from "../core/wire.ts";
import type { Repos } from "../db/repos/index.ts";
import type { RunDeliveryAuthorization, RunRow } from "../db/schema.ts";
import type { RunEventBroker } from "./events.ts";

export const DELIVERY_AUTHORIZED_EVENT = "delivery.authorized";
export const DELIVERY_AUTHORIZATION_REVOKED_EVENT = "delivery.authorization_revoked";

const BODY_KEYS = new Set(["commit", "branch", "openPr", "expectedRemoteSha"]);

/** The operator-supplied half of {@link RunDeliveryAuthorization}. */
export type DeliveryAuthorizationRequest = Omit<RunDeliveryAuthorization, "authorizedAt">;

/** Strictly parse a request body; unknown keys and abbreviated SHAs are refused. */
export function parseDeliveryAuthorizationBody(body: unknown): DeliveryAuthorizationRequest {
	if (body === null || typeof body !== "object" || Array.isArray(body)) {
		throw new ValidationError("delivery authorization body must be a JSON object");
	}
	const obj = body as Record<string, unknown>;
	const unknownKeys = Object.keys(obj).filter((k) => !BODY_KEYS.has(k));
	if (unknownKeys.length > 0) {
		throw new ValidationError(`unknown delivery authorization field(s): ${unknownKeys.join(", ")}`);
	}
	if (!isRunDeliveryCommitSha(obj.commit)) {
		throw new ValidationError("commit must be a full lowercase 40- or 64-hex commit SHA");
	}
	if (typeof obj.branch !== "string" || obj.branch === "") {
		throw new ValidationError("branch must be a non-empty string");
	}
	if (obj.openPr !== undefined && typeof obj.openPr !== "boolean") {
		throw new ValidationError("openPr must be a boolean");
	}
	const expected = obj.expectedRemoteSha;
	if (expected !== undefined && expected !== null && !isRunDeliveryCommitSha(expected)) {
		throw new ValidationError("expectedRemoteSha must be null or a full lowercase commit SHA");
	}
	return {
		commit: obj.commit,
		branch: obj.branch,
		openPr: obj.openPr === true,
		...(expected !== undefined ? { expectedRemoteSha: expected as string | null } : {}),
	};
}

export interface DeliveryAuthorizationInput {
	readonly runId: string;
	readonly repos: Repos;
	readonly broker?: RunEventBroker;
	readonly now?: () => Date;
}

/** Throw the 404/409 a run that cannot take an authorization deserves. */
async function assertAuthorizable(input: DeliveryAuthorizationInput): Promise<RunRow> {
	const run = await input.repos.runs.get(input.runId);
	if (run === null) throw new NotFoundError(`run not found: ${input.runId}`);
	if (run.deliveryMode !== "governed") {
		throw new StateTransitionError(
			`run ${run.id} uses '${run.deliveryMode}' delivery; authorization applies only to governed runs`,
			{ recoveryHint: "dispatch with delivery: { mode: 'governed' }" },
		);
	}
	if (isTerminalRunState(run.state) || run.agentEndedAt !== null) {
		throw new StateTransitionError(
			`run ${run.id} agent has ended (state '${run.state}'); delivery can no longer be authorized`,
			{ recoveryHint: "authorize before the agent exits, or dispatch a continuation" },
		);
	}
	if (await input.repos.events.hasKind(run.id, "cancel.requested")) {
		throw new StateTransitionError(`run ${run.id} has a cancel request; delivery is withheld`);
	}
	return run;
}

function sameAuthorization(
	a: RunDeliveryAuthorization | null,
	b: DeliveryAuthorizationRequest,
): boolean {
	if (a === null) return false;
	return (
		a.commit === b.commit &&
		a.branch === b.branch &&
		a.openPr === b.openPr &&
		a.expectedRemoteSha === b.expectedRemoteSha
	);
}

async function emit(
	input: DeliveryAuthorizationInput,
	kind: string,
	payload: Record<string, unknown>,
): Promise<void> {
	const seq = ((await input.repos.events.maxSeqForRun(input.runId)) ?? 0) + 1;
	const row = await input.repos.events.append({
		runId: input.runId,
		sandboxEventSeq: seq,
		ts: (input.now ?? (() => new Date()))().toISOString(),
		kind,
		stream: "system",
		payload,
	});
	input.broker?.publish(input.runId, row);
}

function raceLost(runId: string): StateTransitionError {
	return new StateTransitionError(
		`run ${runId} agent ended while the authorization was being recorded; it was not stored`,
	);
}

export interface AuthorizeDeliveryResult {
	readonly run: RunRow;
	readonly authorization: RunDeliveryAuthorization;
	/** True when an identical authorization was already stored (no new event). */
	readonly replayed: boolean;
}

/** Bind (or replace) a governed run's exact-commit authorization. */
export async function authorizeDelivery(
	input: DeliveryAuthorizationInput & { readonly body: unknown },
): Promise<AuthorizeDeliveryResult> {
	const request = parseDeliveryAuthorizationBody(input.body);
	const run = await assertAuthorizable(input);
	if (run.branch === null || request.branch !== run.branch) {
		throw new ValidationError(
			`branch '${request.branch}' does not match the run's pinned branch '${run.branch ?? "(none)"}'`,
		);
	}
	const previous = run.deliveryAuthorization;
	if (previous !== null && sameAuthorization(previous, request)) {
		return { run, authorization: previous, replayed: true };
	}
	const authorization: RunDeliveryAuthorization = {
		...request,
		authorizedAt: (input.now ?? (() => new Date()))().toISOString(),
	};
	const updated = await input.repos.runs.setDeliveryAuthorization(run.id, authorization);
	if (updated === null) throw raceLost(run.id);
	await emit(input, DELIVERY_AUTHORIZED_EVENT, { authorization, replaces: previous });
	return { run: updated, authorization, replayed: false };
}

/** Revoke a governed run's authorization while its agent is live. */
export async function revokeDeliveryAuthorization(
	input: DeliveryAuthorizationInput,
): Promise<{ readonly run: RunRow; readonly revoked: boolean }> {
	const run = await assertAuthorizable(input);
	const previous = run.deliveryAuthorization;
	if (previous === null) return { run, revoked: false };
	const updated = await input.repos.runs.setDeliveryAuthorization(run.id, null);
	if (updated === null) throw raceLost(run.id);
	await emit(input, DELIVERY_AUTHORIZATION_REVOKED_EVENT, { revoked: previous });
	return { run: updated, revoked: true };
}
