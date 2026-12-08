/**
 * Coordinator attention (warren#27, docs/design/coordinators.md, "Attention
 * and waiting"): which of a coordinator's workers need a human, and the
 * per-worker inputs the change cursor fingerprints.
 *
 * Everything is derived when the worker list is read; nothing is stored.
 *
 * - `question`: an open question in the questions inbox names the worker.
 * - `failed`: the worker failed.
 * - `pr_ready`: the worker succeeded and its PR is open.
 * - `stalled`: the worker is unfinished and its heartbeat (the watchdog's,
 *   `src/runs/heartbeat.ts`) is at least its project's threshold old.
 *
 * Besides the reasons, each worker's fingerprint input carries its sorted
 * open question IDs (a second question is a change even though the
 * `question` reason stays) and, for an unfinished worker, its count of Warren
 * lifecycle notice events (`EventsRepo.countNotices`), so a steer or any
 * other namespaced lifecycle event wakes `warren wait --parent`.
 */

import { type AttentionReason, DEFAULT_STALL_AFTER_MINUTES } from "../core/wire-coordinator.ts";
import type { CoordinatorWorkerRow } from "../db/repos/coordinators.ts";
import type { EventRow } from "../db/schema.ts";
import { heartbeatIdleMs, isStalled } from "../runs/heartbeat.ts";

const MS_PER_MINUTE = 60_000;

/** The default stall threshold, in milliseconds. */
export const DEFAULT_STALL_AFTER_MS = DEFAULT_STALL_AFTER_MINUTES * MS_PER_MINUTE;

/** Resolve a worker's stall threshold (ms) from its project; never throws. */
export type StallThresholdResolver = (projectId: string | null) => Promise<number>;

/** The reads attention needs. */
export interface AttentionDeps {
	readonly events: {
		listTail(runId: string, limit: number): Promise<EventRow[]>;
		countNotices(runId: string): Promise<number>;
	};
	readonly questions: {
		openIdsByRun(runIds: readonly string[]): Promise<Map<string, string[]>>;
	};
	/** Absent: every worker uses {@link DEFAULT_STALL_AFTER_MS}. */
	readonly stallThreshold?: StallThresholdResolver;
	readonly now?: () => Date;
}

/** One worker's attention and the extra inputs its fingerprint hashes. */
export interface WorkerAttention {
	readonly reasons: readonly AttentionReason[];
	readonly openQuestionIds: readonly string[];
	/** Notice events of an unfinished worker; `null` for a finished one. */
	readonly noticeCount: number | null;
}

function isUnfinished(state: CoordinatorWorkerRow["state"]): boolean {
	return state === "queued" || state === "running";
}

/** The reasons, in `ATTENTION_REASONS` order. */
export function attentionReasons(
	worker: Pick<CoordinatorWorkerRow, "state" | "prState">,
	facts: { readonly hasOpenQuestion: boolean; readonly stalled: boolean },
): AttentionReason[] {
	const reasons: AttentionReason[] = [];
	if (facts.hasOpenQuestion) reasons.push("question");
	if (worker.state === "failed") reasons.push("failed");
	if (worker.state === "succeeded" && worker.prState === "open") reasons.push("pr_ready");
	if (facts.stalled) reasons.push("stalled");
	return reasons;
}

/** One threshold read per project per call. */
function memoizedThreshold(resolve: StallThresholdResolver | undefined): StallThresholdResolver {
	if (resolve === undefined) return async () => DEFAULT_STALL_AFTER_MS;
	const cache = new Map<string | null, Promise<number>>();
	return (projectId) => {
		let hit = cache.get(projectId);
		if (hit === undefined) {
			hit = resolve(projectId);
			cache.set(projectId, hit);
		}
		return hit;
	};
}

/** Attention for each worker, in the same order. */
export async function readAttention(
	deps: AttentionDeps,
	workers: readonly CoordinatorWorkerRow[],
): Promise<WorkerAttention[]> {
	const now = (deps.now ?? (() => new Date()))();
	const threshold = memoizedThreshold(deps.stallThreshold);
	const openByRun = await deps.questions.openIdsByRun(workers.map((w) => w.id));
	return Promise.all(
		workers.map(async (worker): Promise<WorkerAttention> => {
			const openQuestionIds = openByRun.get(worker.id) ?? [];
			let stalled = false;
			let noticeCount: number | null = null;
			if (isUnfinished(worker.state)) {
				const idleMs = await heartbeatIdleMs(deps.events, worker, now, {
					createdAtFallback: true,
				});
				stalled = isStalled(worker.state, idleMs, await threshold(worker.projectId));
				noticeCount = await deps.events.countNotices(worker.id);
			}
			const reasons = attentionReasons(worker, {
				hasOpenQuestion: openQuestionIds.length > 0,
				stalled,
			});
			return { reasons, openQuestionIds, noticeCount };
		}),
	);
}
