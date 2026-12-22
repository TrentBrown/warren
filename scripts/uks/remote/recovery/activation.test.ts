import { Database } from "bun:sqlite";
import { expect, test as run } from "bun:test";
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { scope } from "../../../../src/runtime/remote/profile.ts";
import { recover, watch } from "./adapter.ts";
import { guardFixture } from "./fixture-custody.ts";
import { lab } from "./lab.ts";

const test = run.skipIf(process.platform !== "linux");
type Lab = ReturnType<typeof lab>;

function physical(f: Lab) {
	using db = new Database(f.path("site.db"), { readonly: true });
	const row = db.query<{ value: string }, []>("SELECT value FROM site WHERE id=1").get();
	return JSON.parse(row?.value ?? "{}");
}

// Interrupt only the first transition to active, after the SQL write but
// before commit. The independent guard still sees the bound owner.
function suspendActivation(f: Lab) {
	const code = `
import {Database} from "bun:sqlite";
import {recover} from ${JSON.stringify(join(import.meta.dir, "adapter.ts"))};
const run=Database.prototype.run;
Database.prototype.run=function(sql,...args){
 const result=run.call(this,sql,...args);
 if(sql.startsWith("UPDATE custody") && JSON.parse(args[0][0]).phase==="active"){
  Database.prototype.run=run;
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

test("revoked activation cannot report success after early resume", async () => {
	using f = lab();
	const id = f.entry().generation;
	await using api = await f.api();
	expect(api[Symbol.asyncDispose]).toBeFunction();
	const child = suspendActivation(f);
	try {
		const paused = () => readFileSync(`/proc/${child.pid}/stat`, "utf8").includes(") T ");
		const end = Date.now() + 6000;
		while (!paused() && Date.now() < end) await Bun.sleep(10);
		expect(paused()).toBe(true);
		expect(f.actions().at(-1)).toBe("release");
		guardFixture(f.path("recovery.db"), id);
		const state = physical(f);
		expect(state).toMatchObject({
			generation: id,
			released: true,
			fenced: true,
			clearedOnFence: true,
		});
		expect(existsSync(f.path("evidence"))).toBe(false);
		process.kill(child.pid, "SIGCONT");
		expect(await child.exited).toBe(0);
		expect(Date.now()).toBeLessThan(JSON.parse(state.publication).validBefore);
		expect(await new Response(child.stdout).text()).toBe("stopped\n");
		expect(f.entry().phase).toBe("stopped");
		expect(physical(f)).toMatchObject({ isolated: true, local: "running", held: false });
		expect(f.actions().filter((action) => action === "isolate")).toHaveLength(1);
	} finally {
		if (child.exitCode === null) child.kill("SIGKILL");
		await child.exited;
	}
}, 15000);

async function activate(f: Lab) {
	await using api = await f.api();
	expect(api[Symbol.asyncDispose]).toBeFunction();
	expect((await recover(f.site)).status).toBe("reconnected");
	return f.entry().generation;
}

for (const failure of ["absent", "corrupt", "replacement", "wrong generation"]) {
	test(`journal loss independently fences only the matching publication: ${failure}`, async () => {
		using f = lab();
		const id = await activate(f);
		const journal = f.path("recovery.db");
		const original = f.read("evidence");
		const other = { ...original, validBefore: original.validBefore + 1000 };
		const wrong = failure === "wrong generation";
		const replace = failure === "replacement";
		if (replace) f.save("evidence", other);
		renameSync(journal, f.path("saved"));
		try {
			if (failure === "corrupt") writeFileSync(journal, "invalid database", { mode: 0o600 });
			guardFixture(journal, wrong ? crypto.randomUUID() : id);
			if (wrong) {
				expect(physical(f).fenced).toBeFalsy();
				expect(f.read("evidence")).toEqual(original);
				return;
			}
			expect(physical(f)).toMatchObject({ generation: id, fenced: true, clearedOnFence: !replace });
			expect(Date.now()).toBeLessThan(original.validBefore);
			expect(existsSync(f.path("evidence"))).toBe(replace);
			if (failure !== "corrupt") expect(existsSync(journal)).toBe(false);
		} finally {
			if (failure === "corrupt") unlinkSync(journal);
			renameSync(f.path("saved"), journal);
		}
		expect((await watch(f.site)).status).toBe(replace ? "cleanup-unconfirmed" : "stopped");
		if (replace) expect(f.read("evidence")).toEqual(other);
		else expect(existsSync(f.path("evidence"))).toBe(false);
	}, 15000);
}

test("lost journal before first watch requires independent registration", () => {
	using f = lab();
	const id = f.entry().generation;
	const journal = f.path("recovery.db");
	f.save("evidence", { evidence: { scope: scope(f.link) } });
	renameSync(journal, f.path("saved"));
	guardFixture(journal, crypto.randomUUID());
	expect(physical(f)).toEqual({});
	expect(existsSync(f.path("evidence"))).toBe(true);
	guardFixture(journal, id);
	expect(physical(f)).toMatchObject({ generation: id, fenced: true, clearedOnFence: true });
	expect(existsSync(f.path("evidence"))).toBe(false);
});

test("timer withdraws its publication through expiry without journal access", async () => {
	using f = lab();
	await using api = await f.api();
	expect(api[Symbol.asyncDispose]).toBeFunction();
	f.save("observation", { ...f.read("observation"), deviceValidUntil: Date.now() + 6000 });
	expect((await recover(f.site)).status).toBe("reconnected");
	const id = f.entry().generation;
	const expires = f.read("evidence").validBefore;
	const journal = f.path("recovery.db");
	renameSync(journal, f.path("saved"));
	try {
		const end = Date.now() + 1500;
		while (existsSync(f.path("evidence")) && Date.now() < end) await Bun.sleep(25);
		expect(Date.now()).toBeLessThan(expires);
		expect(existsSync(f.path("evidence"))).toBe(false);
		expect(physical(f)).toMatchObject({ generation: id, fenced: true, clearedOnFence: true });
		await Bun.sleep(Math.max(0, expires - Date.now() + 100));
		expect(existsSync(f.path("evidence"))).toBe(false);
		expect(existsSync(journal)).toBe(false);
	} finally {
		renameSync(f.path("saved"), journal);
	}
	expect((await watch(f.site)).status).toBe("stopped");
}, 15000);
