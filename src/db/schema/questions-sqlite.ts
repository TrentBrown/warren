/**
 * SQLite tables for the questions inbox (docs/design/questions-inbox.md).
 * Re-exported by `./sqlite.ts`; mirrored in `./questions-postgres.ts` and
 * held in parity by `./drift.test.ts`.
 *
 * `project_id` and `run_id` are opaque text with no foreign key: a deleted
 * project or run must never delete a human's recorded answer, and one
 * controller workflow spans several runs. Options, labels, links, the answer
 * and the withdrawal are poster- or console-supplied JSON that Warren stores
 * and returns without interpreting.
 */

import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import {
	INDEX_NAMES,
	QUESTION_STATES,
	type QuestionAnswer,
	type QuestionLabel,
	type QuestionLink,
	type QuestionOption,
	type QuestionWithdrawal,
	TABLE_NAMES,
} from "./columns.ts";

export const questions = sqliteTable(
	TABLE_NAMES.questions,
	{
		id: text("id").primaryKey(),
		externalKey: text("external_key").notNull(),
		projectId: text("project_id").notNull(),
		runId: text("run_id"),
		title: text("title").notNull(),
		body: text("body").notNull(),
		options: text("options", { mode: "json" }).$type<QuestionOption[]>().notNull(),
		recommendedOptionId: text("recommended_option_id"),
		labels: text("labels", { mode: "json" }).$type<QuestionLabel[]>().notNull(),
		links: text("links", { mode: "json" }).$type<QuestionLink[]>().notNull(),
		state: text("state", { enum: QUESTION_STATES }).notNull().default("open"),
		answer: text("answer", { mode: "json" }).$type<QuestionAnswer>(),
		withdrawal: text("withdrawal", { mode: "json" }).$type<QuestionWithdrawal>(),
		createdAt: text("created_at").notNull(),
		updatedAt: text("updated_at").notNull(),
	},
	(t) => [
		uniqueIndex(INDEX_NAMES.questionsExternalKey).on(t.externalKey),
		index(INDEX_NAMES.questionsStateCreated).on(t.state, t.createdAt),
		index(INDEX_NAMES.questionsProject).on(t.projectId),
	],
);

export const questionOutcomes = sqliteTable(
	TABLE_NAMES.questionOutcomes,
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		questionId: text("question_id")
			.notNull()
			.references(() => questions.id, { onDelete: "cascade" }),
		key: text("key").notNull(),
		body: text("body").notNull(),
		links: text("links", { mode: "json" }).$type<QuestionLink[]>().notNull(),
		createdAt: text("created_at").notNull(),
	},
	(t) => [uniqueIndex(INDEX_NAMES.questionOutcomesQuestionKey).on(t.questionId, t.key)],
);

export type QuestionRow = typeof questions.$inferSelect;
export type QuestionInsert = typeof questions.$inferInsert;
export type QuestionOutcomeRow = typeof questionOutcomes.$inferSelect;
export type QuestionOutcomeInsert = typeof questionOutcomes.$inferInsert;
