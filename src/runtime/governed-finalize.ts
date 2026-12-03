/**
 * The governed half of finalize, shared by every backend
 * (docs/design/governed-delivery.md). LocalProvider and Docker run it
 * host-side (`./local/finalize-governed.ts`). The K8s harness runs it in the
 * pod (`./k8s/finalize-collect.ts`).
 *
 * It replaces the standard `push HEAD:<branch>` stage for a governed intent.
 * When the domain authorized nothing (`delivery.commit` absent), it only reads
 * HEAD as evidence. Otherwise it delivers exactly the authorized commit
 * through `pushGovernedCommit`. The `branch_push` / `commits_ahead` stage
 * names and the `reap_failed` + push-rejection events match the standard path,
 * so reap's existing failure handling (`finalizeFailed`,
 * `push_rejected_policy`) applies unchanged.
 */

import type { FinalizeEvent } from "./contract.ts";
import type { FinalizeDeliveryIntent, FinalizeDeliveryResult } from "./contract-delivery.ts";
import { type GovernedGitRunner, pushGovernedCommit, readWorkspaceHead } from "./governed-push.ts";
import { PUSH_REJECTED_EVENT, parsePushRejection } from "./push-rejection.ts";

/** Where a backend records stage outcomes and events. */
export interface GovernedFinalizeSink {
	readonly stageOk: (stage: "branch_push" | "commits_ahead") => void;
	readonly stageSkipped: (stage: "branch_push" | "commits_ahead") => void;
	readonly stageFailed: (stage: "branch_push", err: Error) => void;
	/** Emit reap's `reap_failed` for `branch_push`. */
	readonly failPush: (err: Error) => Promise<void> | void;
	readonly event: (ev: FinalizeEvent) => void;
}

export interface GovernedFinalizeOutcome {
	readonly pushed: boolean;
	readonly commitsAhead: number | null;
	readonly commitsAheadBase: string | null;
	readonly delivery: FinalizeDeliveryResult;
}

/**
 * Run the governed push stage. `countBase` is the backend's resolved
 * commits-ahead base, with the same pre-push pinning it applies on the
 * standard path; `null` skips the count.
 */
export async function finalizeGoverned(
	delivery: FinalizeDeliveryIntent,
	branch: string,
	countBase: string | null,
	git: GovernedGitRunner,
	sink: GovernedFinalizeSink,
): Promise<GovernedFinalizeOutcome> {
	const lease =
		delivery.expectedRemoteSha !== undefined
			? { expectedRemoteSha: delivery.expectedRemoteSha }
			: {};
	if (delivery.commit === undefined) {
		sink.stageSkipped("branch_push");
		sink.stageSkipped("commits_ahead");
		const head = await readWorkspaceHead(git);
		return {
			pushed: false,
			commitsAhead: null,
			commitsAheadBase: null,
			delivery: {
				commit: null,
				branch,
				tree: null,
				headAtFinalize: head,
				headMatchesCommit: false,
				delivered: false,
			},
		};
	}
	const out = await pushGovernedCommit(git, {
		commit: delivery.commit,
		branch,
		countBase,
		...lease,
	});
	const evidence: FinalizeDeliveryResult = {
		commit: delivery.commit,
		branch,
		tree: out.tree,
		headAtFinalize: out.headAtFinalize,
		headMatchesCommit: out.headAtFinalize === delivery.commit,
		...lease,
		delivered: out.delivered,
		...(out.replayed ? { replayed: true } : {}),
		...(out.error !== undefined ? { error: out.error } : {}),
	};
	if (!out.delivered) {
		const err = new Error(out.error ?? "governed delivery failed");
		sink.stageFailed("branch_push", err);
		await sink.failPush(err);
		sink.stageSkipped("commits_ahead");
		const rejection = out.pushOutput !== undefined ? parsePushRejection(out.pushOutput) : null;
		if (rejection !== null) sink.event({ kind: PUSH_REJECTED_EVENT, payload: rejection });
		return { pushed: false, commitsAhead: null, commitsAheadBase: null, delivery: evidence };
	}
	sink.stageOk("branch_push");
	if (countBase === null) sink.stageSkipped("commits_ahead");
	else sink.stageOk("commits_ahead");
	return {
		pushed: true,
		commitsAhead: out.commitsAhead,
		commitsAheadBase: out.commitsAhead !== null ? countBase : null,
		delivery: evidence,
	};
}
