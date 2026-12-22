import { Database } from "bun:sqlite";
import { expect, test as run } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { recover } from "./adapter.ts";
import { request } from "./bridge.ts";
import { guardFixture } from "./fixture-custody.ts";
import { lab } from "./lab.ts";
import * as watchdog from "./watchdog.ts";

const test = run.skipIf(process.platform !== "linux");
type Operation = "recover" | "watch";

// Pause after this process has received a watch reply and updated the
// journal, while its transaction still excludes another watchdog writer.
function suspendConfirmation(f: ReturnType<typeof lab>, operation: Operation) {
	const code = `
import {Database} from "bun:sqlite";
import {readFileSync} from "node:fs";
import {recover, watch} from ${JSON.stringify(join(import.meta.dir, "adapter.ts"))};
const run=Database.prototype.run;
Database.prototype.run=function(sql,...args){
 const result=run.call(this,sql,...args);
 if(sql.startsWith("UPDATE custody") && JSON.parse(args[0][0]).phase==="active"){
  const calls=readFileSync(${JSON.stringify(f.path("actions"))},"utf8").trim().split("\\n");
  if(calls.length>${f.actions().length} && calls.at(-1)==="watch"){
   Database.prototype.run=run;
   process.kill(process.pid,"SIGSTOP");
  }
 }
 return result;
};
console.log((await ${operation}(${JSON.stringify(f.site)})).status);`;
	return Bun.spawn([process.execPath, "--no-env-file", "-e", code], {
		stdout: "pipe",
		stderr: "pipe",
	});
}

for (const operation of ["recover", "watch"] as const) {
	test(`${operation} refuses a supervision lapse during confirmation commit`, async () => {
		using f = lab();
		const id = f.entry().generation;
		await using api = await f.api();
		expect(api[Symbol.asyncDispose]).toBeFunction();
		if (operation === "watch") expect((await recover(f.site)).status).toBe("reconnected");
		const child = suspendConfirmation(f, operation);
		try {
			const paused = () => readFileSync(`/proc/${child.pid}/stat`, "utf8").includes(") T ");
			const end = Date.now() + 6000;
			while (!paused() && Date.now() < end) await Bun.sleep(10);
			expect(paused()).toBe(true);
			expect(f.actions().at(-1)).toBe("watch");
			const { validBefore } = f.read("evidence");
			using journal = new Database(f.path("recovery.db"));
			journal.run("PRAGMA busy_timeout=0");
			expect(() => journal.run("BEGIN IMMEDIATE")).toThrow(/locked/);
			await Bun.sleep(1100);
			f.save("site-clock", 1000);
			guardFixture(f.path("recovery.db"), id);
			expect(existsSync(f.path("evidence"))).toBe(false);
			process.kill(child.pid, "SIGCONT");
			expect(await child.exited).toBe(0);
			expect(Date.now()).toBeLessThan(validBefore);
			expect(await new Response(child.stdout).text()).toBe("stopped\n");
			expect(f.entry().phase).toBe("stopped");
			expect(f.actions().filter((action) => action === "isolate")).toHaveLength(1);
		} finally {
			if (child.exitCode === null) child.kill("SIGKILL");
			await child.exited;
		}
	}, 15000);
}

test("watch expires on either clock even with a longer journal deadline", async () => {
	using f = lab();
	const row = f.entry();
	const before = Date.now();
	const reply = await request(f.site, row, "watch", { phase: row.phase });
	expect(reply.deadline).toBeGreaterThanOrEqual(before + 1000);
	expect(reply.deadline).toBeLessThanOrEqual(reply.at + 1000);
	expect(row.until).toBeGreaterThan(reply.deadline);
	expect(() => watchdog.confirmWatch(row, reply)).not.toThrow();
	expect(() => watchdog.confirmWatch(row, { ...reply, deadline: Date.now() })).toThrow(
		"Watch confirmation expired",
	);
	expect(() => watchdog.confirmWatch(row, { ...reply, started: performance.now() - 1000 })).toThrow(
		"Watch confirmation expired",
	);
});
