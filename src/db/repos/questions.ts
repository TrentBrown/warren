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

import { and, asc, eq, inArray, type SQL } from "drizzle-orm";
import type { SqliteDrizzleDb } from "../client.ts";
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
}
