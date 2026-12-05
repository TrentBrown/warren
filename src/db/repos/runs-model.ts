/**
 * Observed-model write (warren#7). Split out of `runs.ts` for its file-size
 * budget, like the other sibling run-repo bodies.
 *
 * `runs.model` is frozen at dispatch from the resolved frontmatter (the
 * DECLARED model). When the harness reports the model it actually ran and the
 * two differ, the bridge overwrites the column so the run record and per-model
 * cost analytics name the real model. The declared value survives in
 * `rendered_agent_json`.
 */

import { eq } from "drizzle-orm";
import type { SqliteDrizzleDb } from "../client.ts";
import type { DrizzleAdapter } from "./drizzle-adapter.ts";

export async function setModel(adapter: DrizzleAdapter, id: string, model: string): Promise<void> {
	const db = adapter.drizzle as SqliteDrizzleDb;
	const runs = adapter.schema.runs;
	await adapter.runWrite(db.update(runs).set({ model }).where(eq(runs.id, id)));
}
