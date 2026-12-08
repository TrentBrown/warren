/**
 * SQLite table for steer records (docs/design/steering-authority.md).
 * Re-exported by `./sqlite.ts`; mirrored in `./steers-postgres.ts` and held
 * in parity by `./drift.test.ts`.
 *
 * One row per accepted `POST /runs/:id/steer` request. `run_id`,
 * `question_id` and the coordinator columns are opaque back-links with no
 * foreign key, like the other run back-links: the record of who steered a
 * run must survive the rows it names. The enum columns are TS-only
 * narrowing (no SQL CHECK), as everywhere else in the schema.
 */

import { index, sqliteTable, text } from "drizzle-orm/sqlite-core";
import {
	STEER_DISPOSITIONS,
	STEER_KIND_SOURCES,
	STEER_KINDS,
	STEER_SENDER_KINDS,
} from "../../core/wire-steer.ts";
import { INBOX_PRIORITIES, INDEX_NAMES, TABLE_NAMES } from "./columns.ts";

export const runSteers = sqliteTable(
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
