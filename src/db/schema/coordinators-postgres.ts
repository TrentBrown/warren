/**
 * Postgres table for coordinator identity — mirror of
 * `./coordinators-sqlite.ts` (docs/design/coordinators.md). Re-exported by
 * `./postgres.ts`. The migration that creates it enables row-level security
 * (`scripts/check-rls.ts`).
 */

import { index, pgTable, text } from "drizzle-orm/pg-core";
import { INDEX_NAMES, TABLE_NAMES } from "./columns.ts";

export const coordinators = pgTable(
	TABLE_NAMES.coordinators,
	{
		id: text("id").primaryKey(),
		label: text("label"),
		createdAt: text("created_at").notNull(),
		createdBy: text("created_by").notNull(),
	},
	(t) => [index(INDEX_NAMES.coordinatorsCreated).on(t.createdAt)],
);

export type CoordinatorRow = typeof coordinators.$inferSelect;
export type CoordinatorInsert = typeof coordinators.$inferInsert;
