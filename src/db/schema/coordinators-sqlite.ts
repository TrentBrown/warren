/**
 * SQLite table for coordinator identity (docs/design/coordinators.md).
 * Re-exported by `./sqlite.ts`; mirrored in `./coordinators-postgres.ts` and
 * held in parity by `./drift.test.ts`.
 *
 * A coordinator is the durable, Warren-minted ID a coordinating session tags
 * its worker runs with (`runs.coordinator_id`, no foreign key, like the other
 * run back-links). `created_by` is the admitted actor kind at creation; the
 * steer work resolves a sender coordinator to it.
 */

import { index, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { INDEX_NAMES, TABLE_NAMES } from "./columns.ts";

export const coordinators = sqliteTable(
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
