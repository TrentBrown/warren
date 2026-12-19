/**
 * `RunsRepo.create` input, split out of `./runs.ts` (file-size budget).
 * `./runs.ts` re-exports it, so import sites are unchanged.
 */

import type { CloneKind, RunCostBasis, RunDeliveryMode, RunMode, RunRow } from "../schema.ts";

export interface CreateRunInput {
	id?: string;
	agentName: string;
	projectId: string | null;
	prompt: string;
	renderedAgentJson: unknown;
	trigger: string;
	branch?: string;
	sandboxId?: string | null;
	sandboxRunId?: string | null;
	workerId?: string | null; // burrow host (warren-135b), denormalized for routing
	/** Seeds issue back-link (pl-bb70 step 3); null = no seed. */
	seedId?: string | null;
	/** Run mode (pl-0344 / warren-67b6); `batch` default, fixed at run-create time. */
	mode?: RunMode;
	/** Continuation/replicate back-link (warren-4b11 / warren-e96f); null for root runs. */
	parentRunId?: string | null;
	/** Infra-lost auto-retry back-link (warren-4af7); null for first attempts. */
	retryOf?: string | null;
	/** Chain kind (warren-e96f); null for root runs. */
	cloneKind?: CloneKind | null;
	/** Operator-requested target branch (warren-1f81, #419); null = none. */
	targetBranch?: string | null;
	/** Dispatch-supplied git ref the workspace clones from (warren-afeb); null = none. */
	ref?: string | null;
	/** Base-commit pin (warren-aaf7): 40-hex SHA the workspace is cut at; null = none. */
	baseCommit?: string | null;
	/** Declared provider/model frozen at dispatch (warren-2ede); null = none declared.
	 * The bridge later overwrites `model` with the model the harness ran (warren#7). */
	provider?: string | null;
	model?: string | null;
	/** Cost basis (warren-f3c3); defaults to `api`. */
	costBasis?: RunCostBasis;
	/** Delivery mode (docs/design/governed-delivery.md); default `standard`. */
	deliveryMode?: RunDeliveryMode;
	/** Parent coordinator (docs/design/coordinators.md); null = untagged. */
	coordinatorId?: string | null;
	/** Workflow tag (docs/design/steering-authority.md); null = none. */
	workflowId?: string | null;
	/** Queued-instant override (warren-0af9); defaults to the wall clock at insert. */
	now?: Date;
}

/** The nullable back-link columns of a new run row (seed, chain, retry, coordinator). */
export function linkColumns(
	input: CreateRunInput,
): Pick<
	RunRow,
	"seedId" | "parentRunId" | "cloneKind" | "retryOf" | "coordinatorId" | "workflowId"
> {
	return {
		seedId: input.seedId ?? null,
		parentRunId: input.parentRunId ?? null,
		cloneKind: input.cloneKind ?? null,
		retryOf: input.retryOf ?? null,
		coordinatorId: input.coordinatorId ?? null,
		workflowId: input.workflowId ?? null,
	};
}
