/**
 * Governed-delivery writers for the `runs` table
 * (docs/design/governed-delivery.md). They are free functions over the
 * `DrizzleAdapter` with thin `RunsRepo` delegates, following the
 * `runs-stage.ts` / `runs-pr.ts` split.
 *
 * The authorization writers are ONE conditional UPDATE each. The guard
 * requires a governed run, a non-terminal state and `agent_ended_at IS NULL`.
 * Reap stamps `agent_ended_at` (first write wins) before it reads the
 * authorization, so the database serializes "authorize" against "reap". An
 * authorization either lands before reap snapshots it, or matches no row and
 * the caller refuses it. It is never stored and then silently ignored.
 */

import { and, eq, inArray, isNull } from "drizzle-orm";
import type { SqliteDrizzleDb } from "../client.ts";
import type {
	RunDeliveryAuthorization,
	RunDeliveryMode,
	RunDeliveryResult,
	RunRow,
} from "../schema.ts";
import type { DrizzleAdapter } from "./drizzle-adapter.ts";

function liveGovernedGuard(adapter: DrizzleAdapter, id: string) {
	const runs = adapter.schema.runs;
	return and(
		eq(runs.id, id),
		eq(runs.deliveryMode, "governed"),
		inArray(runs.state, ["queued", "running"]),
		isNull(runs.agentEndedAt),
	);
}

/**
 * Store (or replace, or with `null` clear) a governed run's authorization
 * while its agent is live. Returns the updated row, or `null` when the guard
 * matched no row: not governed, terminal, or the agent already ended.
 */
export async function setDeliveryAuthorization(
	adapter: DrizzleAdapter,
	id: string,
	authorization: RunDeliveryAuthorization | null,
): Promise<RunRow | null> {
	const db = adapter.drizzle as SqliteDrizzleDb;
	const rows = await adapter.runReturningAll<RunRow>(
		db
			.update(adapter.schema.runs)
			.set({ deliveryAuthorization: authorization })
			.where(liveGovernedGuard(adapter, id))
			.returning(),
	);
	return rows[0] ?? null;
}

/** Persist reap's delivery evidence for a governed run. Last write wins. */
export async function setDeliveryResult(
	adapter: DrizzleAdapter,
	id: string,
	result: RunDeliveryResult,
): Promise<void> {
	const db = adapter.drizzle as SqliteDrizzleDb;
	const runs = adapter.schema.runs;
	await adapter.runWrite(db.update(runs).set({ deliveryResult: result }).where(eq(runs.id, id)));
}

/** The three delivery columns a new run row starts with (`standard` when unset). */
export function initialDeliveryColumns(mode: RunDeliveryMode | undefined) {
	return {
		deliveryMode: mode ?? ("standard" as const),
		deliveryAuthorization: null,
		deliveryResult: null,
	};
}
