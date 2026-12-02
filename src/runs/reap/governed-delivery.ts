/**
 * Reap side of governed delivery (docs/design/governed-delivery.md).
 *
 * A governed run never pushes HEAD. At reap the domain decides once whether
 * the operator's exact-commit authorization is deliverable. Delivery requires
 * all of these:
 *
 * - an authorization exists;
 * - the run's effective outcome is `succeeded` (the provider-error flip
 *   counts as failed);
 * - no cancel was requested;
 * - the authorization still names the run's branch.
 *
 * The domain then hands finalize a `delivery` intent and records evidence of
 * what happened. Every other case withholds: nothing reaches origin, and the
 * run keeps the terminal state it earned.
 *
 * The authorization is read FRESH here. `reapRun` stamped `agent_ended_at`
 * before the pipeline started, and the authorization endpoint's guarded
 * UPDATE requires that column to be NULL. So the row read below is final: no
 * later authorization can land and be silently ignored.
 */

import type { RunDeliveryResult, RunDeliveryWithheldReason } from "../../core/wire.ts";
import type { RunDeliveryAuthorization, RunRow } from "../../db/schema.ts";
import type { FinalizeResult } from "../../runtime/contract.ts";
import type { FinalizeDeliveryIntent } from "../../runtime/contract-delivery.ts";
import type { ReapPipelineContext, ReapPipelineState } from "./pipeline.ts";
import type { ReapRunInput } from "./types.ts";

export const REAP_DELIVERY_EVENTS = {
	delivered: "reap.delivery_delivered",
	withheld: "reap.delivery_withheld",
	failed: "reap.delivery_failed",
} as const;

/** The reap-time delivery decision for a governed run. */
export type GovernedPlan =
	| { readonly deliver: true; readonly authorization: RunDeliveryAuthorization }
	| {
			readonly deliver: false;
			readonly reason: RunDeliveryWithheldReason;
			readonly authorization: RunDeliveryAuthorization | null;
	  };

/** True when this run uses governed delivery. */
export function isGoverned(run: Pick<RunRow, "deliveryMode">): boolean {
	return run.deliveryMode === "governed";
}

/** Decide whether reap may deliver this governed run's authorized commit. */
export async function planGovernedDelivery(
	input: Pick<ReapRunInput, "repos" | "outcome">,
	run: Pick<RunRow, "id">,
	branch: string | null,
): Promise<GovernedPlan> {
	const fresh = await input.repos.runs.get(run.id);
	const authorization = fresh?.deliveryAuthorization ?? null;
	const withhold = (reason: RunDeliveryWithheldReason): GovernedPlan => ({
		deliver: false,
		reason,
		authorization,
	});
	if (input.outcome === "cancelled") return withhold("cancelled");
	if (await input.repos.events.hasKind(run.id, "cancel.requested")) return withhold("cancelled");
	if (input.outcome !== "succeeded") return withhold("run_failed");
	if (authorization === null) return withhold("no_authorization");
	if (branch === null || authorization.branch !== branch) return withhold("branch_mismatch");
	return { deliver: true, authorization };
}

/** The finalize `delivery` intent for a plan: carries the commit only when deliverable. */
export function deliveryIntentFor(plan: GovernedPlan): FinalizeDeliveryIntent {
	if (!plan.deliver) return { mode: "governed" };
	const { commit, expectedRemoteSha } = plan.authorization;
	return {
		mode: "governed",
		commit,
		...(expectedRemoteSha !== undefined ? { expectedRemoteSha } : {}),
	};
}

/**
 * Fold finalize's delivery evidence into the result row and the pipeline
 * state. A deliverable plan whose backend did not deliver fails closed. That
 * covers a push rejection, a missing commit, and an older backend that
 * ignored `delivery` and therefore pushed nothing. `finalizeFailed` turns the
 * run `failed` and triggers the bundle-only salvage.
 */
export function governedResult(
	plan: GovernedPlan,
	r: FinalizeResult,
	branch: string | null,
	at: string,
): RunDeliveryResult {
	const d = r.delivery;
	const auth = plan.authorization;
	const base = {
		commit: auth?.commit ?? null,
		branch: d?.branch ?? auth?.branch ?? branch,
		tree: d?.tree ?? null,
		headAtFinalize: d?.headAtFinalize ?? null,
		headMatchesCommit: d?.headMatchesCommit ?? false,
		...(auth?.expectedRemoteSha !== undefined ? { expectedRemoteSha: auth.expectedRemoteSha } : {}),
		at,
	};
	if (!plan.deliver) return { outcome: "withheld", reason: plan.reason, ...base };
	if (d?.delivered === true) {
		return { outcome: "delivered", ...base, ...(d.replayed === true ? { replayed: true } : {}) };
	}
	return {
		outcome: "failed",
		...base,
		error:
			d?.error ??
			"finalize backend reported no governed delivery (it may predate governed delivery)",
	};
}

/** Persist + emit one delivery result (best-effort bookkeeping; never throws out). */
export async function recordDeliveryResult(
	ctx: Pick<ReapPipelineContext, "run" | "input" | "emit" | "log">,
	result: RunDeliveryResult,
): Promise<void> {
	try {
		await ctx.input.repos.runs.setDeliveryResult(ctx.run.id, result);
	} catch (err) {
		ctx.log.warn(
			{
				event: "reap.delivery_record_failed",
				err: err instanceof Error ? err.message : String(err),
			},
			"delivery result could not be stamped on the run row",
		);
	}
	await ctx.emit(REAP_DELIVERY_EVENTS[result.outcome], result);
}

/**
 * Apply a governed finalize result to the pipeline state. Returns the
 * recorded result. Withheld and delivered leave the run outcome alone; a
 * failed delivery sets `finalizeFailed`, the same flag a failed HEAD push sets.
 */
export async function applyGovernedFinalize(
	ctx: ReapPipelineContext,
	state: ReapPipelineState,
	plan: GovernedPlan,
	r: FinalizeResult,
): Promise<RunDeliveryResult> {
	const result = governedResult(plan, r, ctx.branch, ctx.now().toISOString());
	if (result.outcome === "failed") state.finalizeFailed = true;
	if (result.outcome !== "delivered") {
		state.branchPushed = false;
		state.commitsAhead = null;
	}
	state.delivery = result;
	state.governedOpenPr = plan.deliver && plan.authorization.openPr;
	await recordDeliveryResult(ctx, result);
	return result;
}

/**
 * Record `withheld` for a governed run whose pipeline never ran. That covers
 * a run that never started, a spawn failure, an orphan, and a failed
 * workspace lookup, all of which push nothing.
 */
export async function recordGovernedSkip(
	ctx: Pick<ReapPipelineContext, "run" | "input" | "emit" | "log">,
	reason: RunDeliveryWithheldReason,
	at: string,
): Promise<void> {
	const fresh = await ctx.input.repos.runs.get(ctx.run.id);
	const auth = fresh?.deliveryAuthorization ?? null;
	await recordDeliveryResult(ctx, {
		outcome: "withheld",
		reason,
		commit: auth?.commit ?? null,
		branch: auth?.branch ?? ctx.run.branch,
		tree: null,
		headAtFinalize: null,
		headMatchesCommit: false,
		at,
	});
}

/**
 * `reapRun`'s single call after the pipeline branch: a governed run whose
 * pipeline produced no delivery result (never started, spawn failure, orphan,
 * failed workspace lookup) records `withheld`. No-op for standard runs.
 */
export async function settleGovernedSkip(
	ctx: Pick<ReapPipelineContext, "run" | "input" | "emit" | "log" | "now"> & {
		readonly state: Pick<ReapPipelineState, "delivery">;
		readonly stateOnEntry: string;
		readonly spawnExecFailed: boolean;
	},
): Promise<void> {
	if (!isGoverned(ctx.run) || ctx.state.delivery !== null) return;
	let reason: RunDeliveryWithheldReason = "run_failed";
	if (ctx.stateOnEntry === "queued") reason = "never_started";
	else if (ctx.spawnExecFailed) reason = "spawn_failed";
	await recordGovernedSkip(ctx, reason, ctx.now().toISOString());
}
