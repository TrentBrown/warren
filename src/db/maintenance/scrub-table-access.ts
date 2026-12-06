/**
 * Per-table reads and writes for the credential backfill (warren#18):
 * which columns each table scrubs, and how a page is read and a row
 * rewritten. The pass itself is `scrub-stored-credentials.ts`.
 */

import { and, asc, eq, gt, lte, sql } from "drizzle-orm";
import { scrubPersistedPayload } from "../../observability/event-scrub.ts";
import type { SqliteDrizzleDb } from "../client.ts";
import type { DrizzleAdapter } from "../repos/drizzle-adapter.ts";

/** One stored row: the columns the scrub reads and what it would write. */
export interface ScrubCandidate {
	readonly id: number;
	readonly runId: string;
	readonly kind: string | null;
	readonly changes: Record<string, unknown> | null;
}

export interface TableAccess {
	maxId(): Promise<number>;
	page(afterId: number, throughId: number, limit: number): Promise<ScrubCandidate[]>;
	write(tx: DrizzleAdapter, id: number, changes: Record<string, unknown>): Promise<void>;
}

function differs(before: unknown, after: unknown): boolean {
	return JSON.stringify(before) !== JSON.stringify(after);
}

export function eventsAccess(adapter: DrizzleAdapter, pattern: RegExp | null): TableAccess {
	const db = adapter.drizzle as SqliteDrizzleDb;
	const events = adapter.schema.events;
	return {
		maxId: async () =>
			(
				await adapter.pickOne(
					db.select({ max: sql<number | null>`max(${events.id})` }).from(events),
				)
			)?.max ?? 0,
		page: async (afterId, throughId, limit) => {
			const rows = await adapter.pickAll(
				db
					.select({
						id: events.id,
						runId: events.runId,
						kind: events.kind,
						payloadJson: events.payloadJson,
					})
					.from(events)
					.where(and(gt(events.id, afterId), lte(events.id, throughId)))
					.orderBy(asc(events.id))
					.limit(limit),
			);
			return rows.map((row) => {
				const scrubbed = scrubPersistedPayload(row.payloadJson, pattern);
				return {
					id: row.id,
					runId: row.runId,
					kind: row.kind,
					changes: differs(row.payloadJson, scrubbed) ? { payloadJson: scrubbed } : null,
				};
			});
		},
		write: async (tx, id, changes) => {
			const txDb = tx.drizzle as SqliteDrizzleDb;
			const txEvents = tx.schema.events;
			await tx.runWrite(txDb.update(txEvents).set(changes).where(eq(txEvents.id, id)));
		},
	};
}

export function toolCallsAccess(adapter: DrizzleAdapter, pattern: RegExp | null): TableAccess {
	const db = adapter.drizzle as SqliteDrizzleDb;
	const toolCalls = adapter.schema.toolCalls;
	return {
		maxId: async () =>
			(
				await adapter.pickOne(
					db.select({ max: sql<number | null>`max(${toolCalls.id})` }).from(toolCalls),
				)
			)?.max ?? 0,
		page: async (afterId, throughId, limit) => {
			const rows = await adapter.pickAll(
				db
					.select({
						id: toolCalls.id,
						runId: toolCalls.runId,
						command: toolCalls.command,
						filePaths: toolCalls.filePaths,
					})
					.from(toolCalls)
					.where(and(gt(toolCalls.id, afterId), lte(toolCalls.id, throughId)))
					.orderBy(asc(toolCalls.id))
					.limit(limit),
			);
			return rows.map((row) => {
				const command = scrubPersistedPayload(row.command, pattern);
				const filePaths = scrubPersistedPayload(row.filePaths, pattern);
				const changed = differs(row.command, command) || differs(row.filePaths, filePaths);
				return {
					id: row.id,
					runId: row.runId,
					kind: null,
					changes: changed ? { command, filePaths } : null,
				};
			});
		},
		write: async (tx, id, changes) => {
			const txDb = tx.drizzle as SqliteDrizzleDb;
			const txToolCalls = tx.schema.toolCalls;
			await tx.runWrite(txDb.update(txToolCalls).set(changes).where(eq(txToolCalls.id, id)));
		},
	};
}
