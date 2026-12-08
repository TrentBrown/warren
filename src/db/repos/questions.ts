/**
 * Repository for the questions inbox (docs/design/questions-inbox.md):
 * the `questions` and `question_outcomes` tables.
 *
 * The rules live in `src/questions/`; this module owns only the queries.
 * Two primitives carry the race safety:
 *
 *   - Inserts are `ON CONFLICT DO NOTHING` against a unique index
 *     (`external_key` for questions, `(question_id, key)` for outcomes). A
 *     losing racer gets `null` back and reads the winner's row.
 *   - A state change is ONE guarded `UPDATE ... WHERE id = ? AND state =
 *     'open' RETURNING`. Two racing answers cannot both land: the second
 *     matches no row and the caller reports 409.
 */

import { and, asc, count, eq, inArray, type SQL, sql } from "drizzle-orm";
import type { PostgresDrizzleDb, SqliteDrizzleDb } from "../client.ts";
import type {
	QuestionAnswer,
	QuestionInsert,
	QuestionOutcomeInsert,
	QuestionOutcomeRow,
	QuestionRow,
	QuestionState,
	QuestionWithdrawal,
} from "../schema.ts";
import type { DrizzleAdapter } from "./drizzle-adapter.ts";

export interface ListQuestionsFilter {
	readonly state?: QuestionState;
	readonly projectId?: string;
	readonly limit: number;
}

/** The terminal write a guarded transition applies: exactly one of the two records. */
export type QuestionTransition =
	| { readonly state: "answered"; readonly answer: QuestionAnswer; readonly at: string }
	| { readonly state: "withdrawn"; readonly withdrawal: QuestionWithdrawal; readonly at: string };

/** What {@link QuestionsRepo.appendOutcome} did. */
export type OutcomeAppend =
	| { readonly kind: "inserted"; readonly row: QuestionOutcomeRow }
	| { readonly kind: "exists"; readonly row: QuestionOutcomeRow }
	| { readonly kind: "cap" };

export class QuestionsRepo {
	constructor(private readonly adapter: DrizzleAdapter) {}

	private get db(): SqliteDrizzleDb {
		return this.adapter.drizzle as SqliteDrizzleDb;
	}

	private get questions() {
		return this.adapter.schema.questions;
	}

	private get outcomes() {
		return this.adapter.schema.questionOutcomes;
	}

	/** Insert a question; `null` when a row with the same `externalKey` already exists. */
	async insertIfAbsent(row: QuestionInsert): Promise<QuestionRow | null> {
		const inserted = await this.adapter.runReturningAll<QuestionRow>(
			this.db.insert(this.questions).values(row).onConflictDoNothing().returning(),
		);
		return inserted[0] ?? null;
	}

	async get(id: string): Promise<QuestionRow | undefined> {
		return await this.adapter.pickOne<QuestionRow>(
			this.db.select().from(this.questions).where(eq(this.questions.id, id)),
		);
	}

	async getByExternalKey(externalKey: string): Promise<QuestionRow | undefined> {
		return await this.adapter.pickOne<QuestionRow>(
			this.db.select().from(this.questions).where(eq(this.questions.externalKey, externalKey)),
		);
	}

	/** Questions oldest first (`created_at`, then `id` for a stable tie-break). */
	async list(filter: ListQuestionsFilter): Promise<QuestionRow[]> {
		const where: SQL[] = [];
		if (filter.state !== undefined) where.push(eq(this.questions.state, filter.state));
		if (filter.projectId !== undefined) where.push(eq(this.questions.projectId, filter.projectId));
		return await this.adapter.pickAll<QuestionRow>(
			this.db
				.select()
				.from(this.questions)
				.where(where.length > 0 ? and(...where) : undefined)
				.orderBy(asc(this.questions.createdAt), asc(this.questions.id))
				.limit(filter.limit),
		);
	}

	/**
	 * Move an open question to its terminal state. Returns the updated row, or
	 * `null` when the question is missing or no longer open.
	 */
	async transitionFromOpen(id: string, change: QuestionTransition): Promise<QuestionRow | null> {
		const set =
			change.state === "answered"
				? { state: change.state, answer: change.answer, updatedAt: change.at }
				: { state: change.state, withdrawal: change.withdrawal, updatedAt: change.at };
		const rows = await this.adapter.runReturningAll<QuestionRow>(
			this.db
				.update(this.questions)
				.set(set)
				.where(and(eq(this.questions.id, id), eq(this.questions.state, "open")))
				.returning(),
		);
		return rows[0] ?? null;
	}

	/** Append an outcome; `null` when the (question, key) pair already exists. */
	async insertOutcomeIfAbsent(row: QuestionOutcomeInsert): Promise<QuestionOutcomeRow | null> {
		const inserted = await this.adapter.runReturningAll<QuestionOutcomeRow>(
			this.db.insert(this.outcomes).values(row).onConflictDoNothing().returning(),
		);
		return inserted[0] ?? null;
	}

	/**
	 * Append an outcome under a per-question cap, in one transaction: the
	 * stored row for an existing key (`exists`), a refusal past the cap
	 * (`cap`), or the inserted row. A concurrent insert of the same key that
	 * wins the unique index is reported as `exists` with the winner's row.
	 */
	async appendOutcome(row: QuestionOutcomeInsert, cap: number): Promise<OutcomeAppend> {
		return this.adapter.runInTransaction(async (tx) => {
			const db = tx.drizzle as SqliteDrizzleDb;
			const outcomes = tx.schema.questionOutcomes;
			// Postgres: lock the question row so concurrent appends to one
			// question serialize, and the count below cannot go stale (READ
			// COMMITTED would otherwise let two new keys both pass the cap).
			// SQLite already serializes writers on its single connection.
			if (tx.dialect === "postgres") {
				await (tx.drizzle as PostgresDrizzleDb).execute(
					sql`SELECT id FROM questions WHERE id = ${row.questionId} FOR UPDATE`,
				);
			}
			const byKey = and(eq(outcomes.questionId, row.questionId), eq(outcomes.key, row.key));
			const existing = await tx.pickOne<QuestionOutcomeRow>(
				db.select().from(outcomes).where(byKey),
			);
			if (existing !== undefined) return { kind: "exists", row: existing };
			const counted = await tx.pickAll(
				db.select({ n: count() }).from(outcomes).where(eq(outcomes.questionId, row.questionId)),
			);
			if (Number(counted[0]?.n ?? 0) >= cap) return { kind: "cap" };
			const inserted = await tx.runReturningAll<QuestionOutcomeRow>(
				db.insert(outcomes).values(row).onConflictDoNothing().returning(),
			);
			if (inserted[0] !== undefined) return { kind: "inserted", row: inserted[0] };
			const winner = await tx.pickOne<QuestionOutcomeRow>(db.select().from(outcomes).where(byKey));
			return winner === undefined ? { kind: "cap" } : { kind: "exists", row: winner };
		});
	}

	/** Outcomes for the given questions, in append order. */
	async listOutcomes(questionIds: readonly string[]): Promise<QuestionOutcomeRow[]> {
		if (questionIds.length === 0) return [];
		return await this.adapter.pickAll<QuestionOutcomeRow>(
			this.db
				.select()
				.from(this.outcomes)
				.where(inArray(this.outcomes.questionId, [...questionIds]))
				.orderBy(asc(this.outcomes.id)),
		);
	}

	/**
	 * Open question IDs for the given runs, grouped by run ID and sorted
	 * (coordinator attention, docs/design/coordinators.md). Runs with no open
	 * question are absent from the map.
	 */
	async openIdsByRun(runIds: readonly string[]): Promise<Map<string, string[]>> {
		const byRun = new Map<string, string[]>();
		if (runIds.length === 0) return byRun;
		const q = this.questions;
		const rows = await this.adapter.pickAll<{ id: string; runId: string | null }>(
			this.db
				.select({ id: q.id, runId: q.runId })
				.from(q)
				.where(and(eq(q.state, "open"), inArray(q.runId, [...runIds])))
				.orderBy(asc(q.id)),
		);
		for (const row of rows) {
			if (row.runId === null) continue;
			const ids = byRun.get(row.runId) ?? [];
			ids.push(row.id);
			byRun.set(row.runId, ids);
		}
		return byRun;
	}
}
