/**
 * Repository for coordinator identity (docs/design/coordinators.md): the
 * `coordinators` table and the coordinator-scoped reads of `runs`.
 *
 * The rules (label limits, ID shape, the worker limit, the change cursor)
 * live in `src/coordinators/`; this module owns only the queries. Worker
 * reads select the summary columns only, so a coordinator poll never loads
 * a run's rendered agent document.
 */

import { asc, count, desc, eq } from "drizzle-orm";
import type { SqliteDrizzleDb } from "../client.ts";
import type { CoordinatorInsert, CoordinatorRow, RunRow } from "../schema.ts";
import type { DrizzleAdapter } from "./drizzle-adapter.ts";

/** The run columns a coordinator worker read returns. */
export type CoordinatorWorkerRow = Pick<
	RunRow,
	| "id"
	| "agentName"
	| "projectId"
	| "state"
	| "failureReason"
	| "prUrl"
	| "prState"
	| "branch"
	| "costUsd"
	| "createdAt"
	| "startedAt"
	| "endedAt"
>;

export class CoordinatorsRepo {
	constructor(private readonly adapter: DrizzleAdapter) {}

	private get db(): SqliteDrizzleDb {
		return this.adapter.drizzle as SqliteDrizzleDb;
	}

	private get coordinators() {
		return this.adapter.schema.coordinators;
	}

	private get runs() {
		return this.adapter.schema.runs;
	}

	async insert(row: CoordinatorInsert): Promise<CoordinatorRow> {
		const inserted = await this.adapter.runReturningAll<CoordinatorRow>(
			this.db.insert(this.coordinators).values(row).returning(),
		);
		const stored = inserted[0];
		if (stored === undefined) throw new Error(`coordinator insert returned no row: ${row.id}`);
		return stored;
	}

	async get(id: string): Promise<CoordinatorRow | undefined> {
		return await this.adapter.pickOne<CoordinatorRow>(
			this.db.select().from(this.coordinators).where(eq(this.coordinators.id, id)),
		);
	}

	/** Coordinators newest first (`created_at`, then `id` for a stable tie-break). */
	async list(limit: number): Promise<CoordinatorRow[]> {
		return await this.adapter.pickAll<CoordinatorRow>(
			this.db
				.select()
				.from(this.coordinators)
				.orderBy(desc(this.coordinators.createdAt), desc(this.coordinators.id))
				.limit(limit),
		);
	}

	/** How many runs carry this coordinator tag. */
	async countWorkers(coordinatorId: string): Promise<number> {
		const rows = await this.adapter.pickAll<{ n: number }>(
			this.db
				.select({ n: count() })
				.from(this.runs)
				.where(eq(this.runs.coordinatorId, coordinatorId)),
		);
		return Number(rows[0]?.n ?? 0);
	}

	/** Every run tagged with this coordinator, oldest first (`created_at`, then `id`). */
	async listWorkers(coordinatorId: string): Promise<CoordinatorWorkerRow[]> {
		const r = this.runs;
		return await this.adapter.pickAll<CoordinatorWorkerRow>(
			this.db
				.select({
					id: r.id,
					agentName: r.agentName,
					projectId: r.projectId,
					state: r.state,
					failureReason: r.failureReason,
					prUrl: r.prUrl,
					prState: r.prState,
					branch: r.branch,
					costUsd: r.costUsd,
					createdAt: r.createdAt,
					startedAt: r.startedAt,
					endedAt: r.endedAt,
				})
				.from(r)
				.where(eq(r.coordinatorId, coordinatorId))
				.orderBy(asc(r.createdAt), asc(r.id)),
		);
	}
}
