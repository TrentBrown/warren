/**
 * Postgres table for steer records — mirror of `./steers-sqlite.ts`
 * (docs/design/steering-authority.md). Re-exported by `./postgres.ts`. The
 * migration that creates it enables row-level security
 * (`scripts/check-rls.ts`).
 */

import { index, pgTable, text } from "drizzle-orm/pg-core";
import {
	STEER_DISPOSITIONS,
	STEER_KIND_SOURCES,
	STEER_KINDS,
	STEER_SENDER_KINDS,
} from "../../core/wire-steer.ts";
import { INBOX_PRIORITIES, INDEX_NAMES, TABLE_NAMES } from "./columns.ts";

export const runSteers = pgTable(
	TABLE_NAMES.runSteers,
	{
		id: text("id").primaryKey(),
		runId: text("run_id").notNull(),
		sentAt: text("sent_at").notNull(),
		principal: text("principal").notNull(),
		senderKind: text("sender_kind", { enum: STEER_SENDER_KINDS }).notNull(),
		senderCoordinatorId: text("sender_coordinator_id"),
		senderLabel: text("sender_label"),
		senderName: text("sender_name"),
		senderVerification: text("sender_verification").notNull(),
		kind: text("kind", { enum: STEER_KINDS }).notNull(),
		kindSource: text("kind_source", { enum: STEER_KIND_SOURCES }).notNull(),
		body: text("body").notNull(),
		questionId: text("question_id"),
		workflowId: text("workflow_id"),
		runCoordinatorId: text("run_coordinator_id"),
		runWorkflowId: text("run_workflow_id"),
		priority: text("priority", { enum: INBOX_PRIORITIES }).notNull(),
		disposition: text("disposition", { enum: STEER_DISPOSITIONS }).notNull(),
		messageId: text("message_id"),
		grantQuestionId: text("grant_question_id"),
	},
	(t) => [
		index(INDEX_NAMES.runSteersRunSent).on(t.runId, t.sentAt),
		index(INDEX_NAMES.runSteersQuestion).on(t.questionId),
	],
);

export type RunSteerRow = typeof runSteers.$inferSelect;
export type RunSteerInsert = typeof runSteers.$inferInsert;
