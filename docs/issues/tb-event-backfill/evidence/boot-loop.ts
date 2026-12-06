/**
 * warren#19: `bootFixture`, `GET /healthz` and `stop()` in a loop, as the
 * issue's reproduction describes. Exit 1 when any cycle fails.
 *
 *   bun boot-loop.ts <cycles>
 */

import { bootFixture } from "../../../../scripts/ui-visual/fixture-boot.ts";

const cycles = Number(process.argv[2] ?? 20);
let fails = 0;
for (let i = 0; i < cycles; i += 1) {
	try {
		const handle = await bootFixture({ uiDistDir: null });
		const res = await fetch(`${handle.output.baseUrl}/healthz`);
		await handle.stop();
		if (res.status !== 200) fails += 1;
	} catch (err) {
		fails += 1;
		console.log(`cycle ${i}: ${err instanceof Error ? err.message.slice(0, 300) : String(err)}`);
	}
}
console.log(`boot-loop: ${fails} of ${cycles} cycles failed`);
process.exit(fails === 0 ? 0 : 1);
