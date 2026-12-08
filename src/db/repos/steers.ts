/**
 * Repository for steer records (docs/design/steering-authority.md): the
 * `run_steers` table.
 *
 * The rules (validation, the per-run limit, attribution, delivery) live in
 * `src/steers/`; this module owns only the queries. A record is written
 * before delivery is attempted, then its disposition is settled once, so a
 * delivered message always has a record.
 */

import { asc, count, eq, inArray } from "drizzle-orm";
import type { SqliteDrizzleDb } from "../client.ts";
import type { RunSteerInsert, RunSteerRow } from "../schema.ts";
import type { DrizzleAdapter } from "./drizzle-adapter.ts";

/** The columns a coordinator worker summary reads. */
export type RunSteerSummaryRow = Pick<
	RunSteerRow,
	"id" | "runId" | "kind" | "disposition" | "sentAt" | "senderKind" | "senderCoordinatorId"
>;

export class SteersRepo {
	constructor(private readonly adapter: DrizzleAdapter) {}

	private get db(): SqliteDrizzleDb {
		return this.adapter.drizzle as SqliteDrizzleDb;
	}

	private get steers() {
		return this.adapter.schema.runSteers;
	}

	async insert(row: RunSteerInsert): Promise<RunSteerRow> {
		const inserted = await this.adapter.runReturningAll<RunSteerRow>(
			this.db.insert(this.steers).values(row).returning(),
		);
		const stored = inserted[0];
		if (stored === undefined) throw new Error(`steer insert returned no row: ${row.id}`);
		return stored;
	}

	/** Settle a written record: `delivered` with its inbox message, or `failed`. */
	async settle(
		id: string,
		change:
			| { readonly disposition: "delivered"; readonly messageId: string }
			| {
					readonly disposition: "failed";
			  },
	): Promise<RunSteerRow> {
		const set =
			change.disposition === "delivered"
				? { disposition: change.disposition, messageId: change.messageId }
				: { disposition: change.disposition };
		const rows = await this.adapter.runReturningAll<RunSteerRow>(
			this.db.update(this.steers).set(set).where(eq(this.steers.id, id)).returning(),
		);
		const stored = rows[0];
		if (stored === undefined) throw new Error(`steer record vanished before it settled: ${id}`);
		return stored;
	}

	/** A run's steers, oldest first (`sent_at`, then `id` for a stable tie-break). */
	async listByRun(runId: string): Promise<RunSteerRow[]> {
		return await this.adapter.pickAll<RunSteerRow>(
			this.db
				.select()
				.from(this.steers)
				.where(eq(this.steers.runId, runId))
				.orderBy(asc(this.steers.sentAt), asc(this.steers.id)),
		);
	}

	/** How many steers a run holds. */
	async countByRun(runId: string): Promise<number> {
		const rows = await this.adapter.pickAll<{ n: number }>(
			this.db.select({ n: count() }).from(this.steers).where(eq(this.steers.runId, runId)),
		);
		return Number(rows[0]?.n ?? 0);
	}

	/** Compact summaries of the given runs' steers, oldest first per run. */
	async summariesForRuns(runIds: readonly string[]): Promise<RunSteerSummaryRow[]> {
		if (runIds.length === 0) return [];
		const s = this.steers;
		return await this.adapter.pickAll<RunSteerSummaryRow>(
			this.db
				.select({
					id: s.id,
					runId: s.runId,
					kind: s.kind,
					disposition: s.disposition,
					sentAt: s.sentAt,
					senderKind: s.senderKind,
					senderCoordinatorId: s.senderCoordinatorId,
				})
				.from(s)
				.where(inArray(s.runId, [...runIds]))
				.orderBy(asc(s.runId), asc(s.sentAt), asc(s.id)),
		);
	}
}
