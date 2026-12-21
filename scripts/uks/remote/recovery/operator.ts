import { readFileSync } from "node:fs";
import { join } from "node:path";
import { recover, watch } from "./adapter.ts";
import { host } from "./bridge.ts";
import { arm, privatePath } from "./journal.ts";

if (import.meta.main) {
	try {
		if (process.platform !== "linux" || process.argv.length !== 3) throw new Error();
		process.umask(0o077);
		const op = process.argv[2];
		if (op === "arm") {
			const file = join(host.root, "approval.json");
			privatePath(file);
			arm(host.root, readFileSync(file, "utf8"));
			console.log("armed");
		} else if (op === "loss" || op === "watch") {
			const result = await (op === "loss" ? recover(host) : watch(host));
			console.log(result.status);
			if (result.status !== "guarded" && result.status !== "reconnected") process.exitCode = 1;
		} else throw new Error();
	} catch {
		console.error("Recovery unconfirmed. Keep dispatch locked and verify isolation.");
		process.exitCode = 2;
	}
}
