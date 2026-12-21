import { Database } from "bun:sqlite";
import { lstatSync, realpathSync } from "node:fs";

// Observe an existing local primary only after the independent interlock
// excludes new work. Absence of automation is deliberate for this profile.
export function idle(path: string) {
	const st = lstatSync(path);
	if (realpathSync(path) !== path || !st.isFile() || st.nlink !== 1 || st.mode & 0o022)
		return false;
	using db = new Database(path, { readonly: true });
	db.run("PRAGMA query_only=ON");
	db.run("PRAGMA trusted_schema=OFF");
	return db.transaction(() => {
		const busy = db
			.query(`SELECT 1 FROM runs WHERE worker_id IS NOT NULL OR state IS NULL
 OR state NOT IN ('succeeded','failed','cancelled')
 UNION ALL SELECT 1 FROM plan_runs
 UNION ALL SELECT 1 FROM triggers
 UNION ALL SELECT 1 FROM run_inbox
 UNION ALL SELECT 1 FROM run_steers
 LIMIT 1`)
			.get();
		return !busy;
	})();
}
