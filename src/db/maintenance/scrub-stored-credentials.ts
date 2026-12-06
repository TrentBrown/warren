/**
 * Credential backfill for rows stored before warren#8 (warren#18).
 *
 * Since warren#8, `EventsRepo.append` scrubs every event payload with
 * {@link scrubPersistedPayload} before the insert, and the `tool_calls`
 * rollup is extracted from that scrubbed row. Rows written earlier are still
 * raw. This pass rewrites them through the same scrub, so stored history
 * matches what a new event gets:
 *
 *   - `events.payload_json`, scrubbed as `append` scrubs it;
 *   - `tool_calls.command` and `tool_calls.file_paths`, the strings the
 *     rollup copied out of a raw payload, scrubbed the same way.
 *
 * ## Safe while warren is serving
 *
 * - Keyset batches by `id`, bounded by the table's highest id when the pass
 *   starts. Rows appended after that were scrubbed on the way in.
 * - Each batch reads outside a transaction, then writes only the changed
 *   rows in one short transaction, then sleeps `pauseMs`, so the server's
 *   own writers get the database between batches. No lock is held across
 *   batches.
 * - Events are append-only, so a row read here is never rewritten by the
 *   server meanwhile. The only concurrent `tool_calls` write sets
 *   `is_error` / `result_bytes`, which this pass does not touch.
 *
 * ## Idempotent and resumable
 *
 * The scrub is idempotent (`[redacted]` matches no shape), so a row scrubbed
 * once is unchanged on the next pass and costs no write. A pass stopped at
 * any point is resumed by running it again; `afterId` skips the rows a
 * reported batch already covered.
 *
 * ## Dry run
 *
 * `dryRun` reads and scrubs in memory and writes nothing. The report holds
 * counts, event kinds and ids only, never a payload value.
 */

import { and, asc, eq, gt, lte, sql } from "drizzle-orm";
import { scrubPersistedPayload } from "../../observability/event-scrub.ts";
import type { AnyWarrenDb, SqliteDrizzleDb } from "../client.ts";
import { DrizzleAdapter } from "../repos/drizzle-adapter.ts";

export const SCRUB_TABLES = ["events", "tool_calls"] as const;
export type ScrubTable = (typeof SCRUB_TABLES)[number];

export const DEFAULT_SCRUB_BATCH_SIZE = 200;
/**
 * The largest batch: 1000 single-row updates is one short transaction on
 * either dialect, so no allowed setting holds the write lock for long.
 */
export const MAX_SCRUB_BATCH_SIZE = 1000;
export const DEFAULT_SCRUB_PAUSE_MS = 50;
/** The longest pause between batches, one minute. */
export const MAX_SCRUB_PAUSE_MS = 60_000;

export interface ScrubBatchProgress {
	readonly table: ScrubTable;
	/** Highest id this batch covered: pass it as `afterId` to resume after it. */
	readonly lastId: number;
	readonly scanned: number;
	readonly changed: number;
}

export interface ScrubTableReport {
	readonly table: ScrubTable;
	/** The pass started after this id. */
	readonly afterId: number;
	/** The table's highest id when the pass started; later rows were scrubbed on insert. */
	readonly throughId: number;
	/** Highest id covered; equals `throughId` once the pass finished. */
	readonly lastId: number;
	readonly scanned: number;
	/** Rows whose stored value differs from its scrub (rewritten unless dry run). */
	readonly changed: number;
	/** Distinct runs with a changed row. */
	readonly runs: number;
	/** Changed rows per event kind (`events` only). */
	readonly byKind: Readonly<Record<string, number>>;
}

export interface ScrubStoredCredentialsOptions {
	readonly tables?: readonly ScrubTable[];
	readonly dryRun: boolean;
	/** The env-value matcher: `buildPersistedEnvSecretPattern(<server env>)`. */
	readonly envSecretPattern: RegExp | null;
	/** Start after this id. Only with a single table. Default 0. */
	readonly afterId?: number;
	readonly batchSize?: number;
	readonly pauseMs?: number;
	readonly onBatch?: (progress: ScrubBatchProgress) => void;
	/** Test seam for the pause between batches. */
	readonly sleep?: (ms: number) => Promise<void>;
}

/** One stored row: the columns the scrub reads and what it would write. */
interface ScrubCandidate {
	readonly id: number;
	readonly runId: string;
	readonly kind: string | null;
	readonly changes: Record<string, unknown> | null;
}

interface TableAccess {
	maxId(): Promise<number>;
	page(afterId: number, throughId: number, limit: number): Promise<ScrubCandidate[]>;
	write(tx: DrizzleAdapter, id: number, changes: Record<string, unknown>): Promise<void>;
}

function differs(before: unknown, after: unknown): boolean {
	return JSON.stringify(before) !== JSON.stringify(after);
}

function eventsAccess(adapter: DrizzleAdapter, pattern: RegExp | null): TableAccess {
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

function toolCallsAccess(adapter: DrizzleAdapter, pattern: RegExp | null): TableAccess {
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

function boundedInteger(name: string, value: number, min: number, max: number): number {
	if (!Number.isSafeInteger(value) || value < min || value > max) {
		throw new Error(
			`${name} must be an integer from ${min} to ${max} (got ${JSON.stringify(value)})`,
		);
	}
	return value;
}

interface PendingWrite {
	readonly id: number;
	readonly changes: Record<string, unknown>;
}

/** The changed rows of a page, tallied into `runs` and `byKind` on the way. */
function pendingWrites(
	page: readonly ScrubCandidate[],
	runs: Set<string>,
	byKind: Record<string, number>,
): PendingWrite[] {
	const writes: PendingWrite[] = [];
	for (const row of page) {
		if (row.changes === null) continue;
		writes.push({ id: row.id, changes: row.changes });
		runs.add(row.runId);
		if (row.kind !== null) byKind[row.kind] = (byKind[row.kind] ?? 0) + 1;
	}
	return writes;
}

/** Write one batch's changed rows in a single short transaction. */
async function writeBatch(
	adapter: DrizzleAdapter,
	access: TableAccess,
	writes: readonly PendingWrite[],
): Promise<void> {
	if (writes.length === 0) return;
	await adapter.runInTransaction(async (tx) => {
		for (const row of writes) await access.write(tx, row.id, row.changes);
	});
}

async function scrubTable(
	adapter: DrizzleAdapter,
	table: ScrubTable,
	access: TableAccess,
	options: ScrubStoredCredentialsOptions,
): Promise<ScrubTableReport> {
	const batchSize = boundedInteger(
		"batchSize",
		options.batchSize ?? DEFAULT_SCRUB_BATCH_SIZE,
		1,
		MAX_SCRUB_BATCH_SIZE,
	);
	const pauseMs = boundedInteger(
		"pauseMs",
		options.pauseMs ?? DEFAULT_SCRUB_PAUSE_MS,
		0,
		MAX_SCRUB_PAUSE_MS,
	);
	const sleep = options.sleep ?? ((ms: number) => Bun.sleep(ms));
	const afterId = options.afterId ?? 0;
	const throughId = await access.maxId();
	const runs = new Set<string>();
	const byKind: Record<string, number> = {};
	let lastId = afterId;
	let scanned = 0;
	let changed = 0;
	while (lastId < throughId) {
		const page = await access.page(lastId, throughId, batchSize);
		const last = page.at(-1);
		if (last === undefined) break;
		const writes = pendingWrites(page, runs, byKind);
		if (!options.dryRun) await writeBatch(adapter, access, writes);
		lastId = last.id;
		scanned += page.length;
		changed += writes.length;
		options.onBatch?.({ table, lastId, scanned: page.length, changed: writes.length });
		if (lastId < throughId && pauseMs > 0) await sleep(pauseMs);
	}
	return { table, afterId, throughId, lastId, scanned, changed, runs: runs.size, byKind };
}

/**
 * Scrub credentials out of stored rows, table by table (`events` first, so
 * the rollup pass sees the events' final state). Returns one report per
 * table. Throws on a usage error before touching the database.
 */
export async function scrubStoredCredentials(
	db: AnyWarrenDb,
	options: ScrubStoredCredentialsOptions,
): Promise<ScrubTableReport[]> {
	const tables = options.tables ?? SCRUB_TABLES;
	if (options.afterId !== undefined) {
		if (tables.length !== 1) throw new Error("afterId needs exactly one table");
		boundedInteger("afterId", options.afterId, 0, Number.MAX_SAFE_INTEGER);
	}
	const adapter = DrizzleAdapter.for(db);
	const reports: ScrubTableReport[] = [];
	for (const table of SCRUB_TABLES.filter((t) => tables.includes(t))) {
		const access =
			table === "events"
				? eventsAccess(adapter, options.envSecretPattern)
				: toolCallsAccess(adapter, options.envSecretPattern);
		reports.push(await scrubTable(adapter, table, access, options));
	}
	return reports;
}
