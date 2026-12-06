/** The race harness's child: open the database the way warren boots it, then close. */

import { openDatabase } from "../../../../src/db/client.ts";

const path = process.argv[2];
if (path === undefined) process.exit(2);
try {
	const db = await openDatabase({ path });
	await db.close();
} catch (err) {
	console.log(`child: ${err instanceof Error ? err.message : String(err)}`);
	process.exit(1);
}
