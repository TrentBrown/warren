/**
 * warren#19 race harness. Each run seeds the ui-visual fixture database the
 * way `bootFixture` does, spawns a child that opens it with `openDatabase`,
 * and forces the parent's garbage collection 20-60 ms later. On the old
 * `src/db/client.ts` that collection runs the seeder's deferred close, whose
 * checkpoint lock fails the child's first pragma with `database is locked`.
 *
 *   bun race.ts <runs> --max-fails <n>   exit 1 when more than n runs fail
 *   bun race.ts <runs> --min-fails <n>   exit 1 when fewer than n runs fail
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { seedFixtureDb } from "../../../../scripts/ui-visual/fixture-data.ts";

const runs = Number(process.argv[2] ?? 200);
const flag = process.argv[3];
const bound = Number(process.argv[4]);
let fails = 0;
for (let i = 0; i < runs; i += 1) {
	const root = mkdtempSync(join(tmpdir(), "warren-19-race-"));
	const dbPath = join(root, "data", "warren.db");
	await seedFixtureDb({
		dbPath,
		seedsProjectPath: join(root, "p1"),
		plainProjectPath: join(root, "p2"),
	});
	const child = Bun.spawn(["bun", join(import.meta.dir, "child-open.ts"), dbPath], {
		stdout: "pipe",
		stderr: "pipe",
	});
	await Bun.sleep(20 + Math.floor(Math.random() * 40));
	Bun.gc(true);
	if ((await child.exited) !== 0) fails += 1;
	rmSync(root, { recursive: true, force: true });
}
console.log(`race: ${fails} of ${runs} child opens failed`);
const ok = flag === "--max-fails" ? fails <= bound : flag === "--min-fails" ? fails >= bound : true;
process.exit(ok ? 0 : 1);
