/**
 * Postgres tables for the questions inbox — mirror of `./questions-sqlite.ts`
 * (docs/design/questions-inbox.md). Re-exported by `./postgres.ts`. The
 * migration that creates them enables row-level security on both
 * (`scripts/check-rls.ts`).
 */

import { index, jsonb, pgTable, serial, text, uniqueIndex } from "drizzle-orm/pg-core";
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

export const questions = pgTable(
	TABLE_NAMES.questions,
	{
		id: text("id").primaryKey(),
		externalKey: text("external_key").notNull(),
		projectId: text("project_id").notNull(),
		runId: text("run_id"),
		title: text("title").notNull(),
		body: text("body").notNull(),
		options: jsonb("options").$type<QuestionOption[]>().notNull(),
		recommendedOptionId: text("recommended_option_id"),
		labels: jsonb("labels").$type<QuestionLabel[]>().notNull(),
		links: jsonb("links").$type<QuestionLink[]>().notNull(),
		state: text("state", { enum: QUESTION_STATES }).notNull().default("open"),
		answer: jsonb("answer").$type<QuestionAnswer>(),
		withdrawal: jsonb("withdrawal").$type<QuestionWithdrawal>(),
		createdAt: text("created_at").notNull(),
		updatedAt: text("updated_at").notNull(),
	},
	(t) => [
		uniqueIndex(INDEX_NAMES.questionsExternalKey).on(t.externalKey),
		index(INDEX_NAMES.questionsStateCreated).on(t.state, t.createdAt),
		index(INDEX_NAMES.questionsProject).on(t.projectId),
	],
);

export const questionOutcomes = pgTable(
	TABLE_NAMES.questionOutcomes,
	{
		id: serial("id").primaryKey(),
		questionId: text("question_id")
			.notNull()
			.references(() => questions.id, { onDelete: "cascade" }),
		key: text("key").notNull(),
		body: text("body").notNull(),
		links: jsonb("links").$type<QuestionLink[]>().notNull(),
		createdAt: text("created_at").notNull(),
	},
	(t) => [uniqueIndex(INDEX_NAMES.questionOutcomesQuestionKey).on(t.questionId, t.key)],
);
