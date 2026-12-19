import { and, eq, isNull } from "drizzle-orm";
import type { SqliteDrizzleDb } from "../client.ts";
import type { RunRow } from "../schema.ts";
import type { DrizzleAdapter } from "./drizzle-adapter.ts";

export const REMOTE_WORKER = "warren:kubernetes:synthetic:v1";

export function pendingWorker(adapter: DrizzleAdapter) {
	const db = adapter.drizzle as SqliteDrizzleDb;
	const r = adapter.schema.runs;
	return adapter.pickOne<RunRow>(
		db
			.select()
			.from(r)
			.where(and(eq(r.workerId, REMOTE_WORKER), isNull(r.reapedAt)))
			.limit(1),
	);
}

// A remote worker has no local workspace or local sandbox handle. Its JSON
// descriptor holds the frozen input and the evolving UID, intent and receipt.
// Compare both descriptor and state so a stale observer cannot undo cancellation.
export async function remoteChange(
	adapter: DrizzleAdapter,
	row: RunRow,
	patch: Partial<
		Pick<
			RunRow,
			| "renderedAgentJson"
			| "state"
			| "startedAt"
			| "endedAt"
			| "agentEndedAt"
			| "failureReason"
			| "commitsAhead"
			| "reapedAt"
		>
	>,
) {
	const db = adapter.drizzle as SqliteDrizzleDb;
	const r = adapter.schema.runs;
	const rows = await adapter.runReturningAll<RunRow>(
		db
			.update(r)
			.set(patch)
			.where(
				and(
					eq(r.id, row.id),
					eq(r.workerId, REMOTE_WORKER),
					eq(r.state, row.state),
					isNull(r.reapedAt),
					eq(r.renderedAgentJson, row.renderedAgentJson),
				),
			)
			.returning(),
	);
	return rows[0];
}
