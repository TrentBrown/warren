import { Database } from "bun:sqlite";
import { expect, test as run } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { watch } from "./adapter.ts";
import { guardFixture } from "./fixture-custody.ts";
import { lab } from "./lab.ts";

const test = run.skipIf(process.platform !== "linux");
type Lab = ReturnType<typeof lab>;

// Stop the real recovery owner after it updates the binding and before
// its immediate transaction commits. Killing it here would release the lock.
function suspendAtBinding(f: Lab, replace: boolean) {
	const code = `
import {Database} from "bun:sqlite";
import {readFileSync,writeFileSync} from "node:fs";
const file=${JSON.stringify(f.path("evidence"))};
import {recover} from ${JSON.stringify(join(import.meta.dir, "adapter.ts"))};
const run=Database.prototype.run;
Database.prototype.run=function(sql,...args){
 const result=run.call(this,sql,...args);
 if(sql.startsWith("UPDATE custody") && JSON.parse(args[0][0]).phase==="bound"){
  const bytes=readFileSync(file,"utf8");
  writeFileSync(${JSON.stringify(f.path("original"))},bytes);
  const report=JSON.parse(bytes);
  if(${replace})writeFileSync(file,JSON.stringify({...report,validBefore:report.validBefore+10000}));
  process.kill(process.pid,"SIGSTOP");
 }
 return result;
};
console.log((await recover(${JSON.stringify(f.site)})).status);`;
	return Bun.spawn([process.execPath, "--no-env-file", "-e", code], {
		stdout: "pipe",
		stderr: "pipe",
	});
}
function suspended(pid: number) {
	return readFileSync(`/proc/${pid}/stat`, "utf8").includes(") T ");
}
function locked(f: Lab) {
	using db = new Database(f.path("recovery.db"), { readwrite: true, create: false });
	db.run("PRAGMA busy_timeout=0");
	expect(() => db.run("BEGIN IMMEDIATE")).toThrow(/locked/);
}

function fence(f: Lab) {
	using db = new Database(f.path("site.db"), { readonly: true });
	const row = db.query<{ value: string }, []>("SELECT value FROM site WHERE id=1").get();
	return JSON.parse(row?.value ?? "{}");
}

for (const replace of [false, true]) {
	test(`guard fences through a suspended binding writer, replacement ${replace}`, async () => {
		using f = lab();
		const id = f.entry().generation;
		f.save("observation", { ...f.read("observation"), deviceValidUntil: Date.now() + 5000 });
		await using api = await f.api();
		expect(api[Symbol.asyncDispose]).toBeFunction();
		const child = suspendAtBinding(f, replace);
		try {
			const end = Date.now() + 4000;
			while (!suspended(child.pid) && Date.now() < end) await Bun.sleep(5);
			expect(suspended(child.pid)).toBe(true);
			locked(f);
			const report = f.read("original");
			const other = { ...report, validBefore: report.validBefore + 10000 };
			guardFixture(f.path("recovery.db"), id);
			expect(Date.now()).toBeLessThan(report.validBefore);
			expect(fence(f)).toMatchObject({ generation: id, fenced: true, clearedOnFence: !replace });
			expect(existsSync(f.path("evidence"))).toBe(replace);
			await Bun.sleep(Math.max(0, report.validBefore - Date.now() + 120));
			expect(suspended(child.pid)).toBe(true);
			locked(f);
			expect(existsSync(f.path("evidence"))).toBe(replace);
			expect(fence(f)).toMatchObject({ generation: id, fenced: true, clearedOnFence: !replace });
			process.kill(child.pid, "SIGCONT");
			expect(await child.exited).toBe(0);
			const expected = replace ? "cleanup-unconfirmed" : "stopped";
			expect(await new Response(child.stdout).text()).toBe(`${expected}\n`);
			expect((await watch(f.site)).status).toBe(expected);
			expect(f.actions()).not.toContain("release");
			if (replace) expect(f.read("evidence")).toEqual(other);
		} finally {
			if (child.exitCode === null) child.kill("SIGKILL");
			await child.exited;
		}
	}, 15000);
}
