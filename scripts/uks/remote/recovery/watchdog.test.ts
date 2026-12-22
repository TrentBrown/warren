import { Database } from "bun:sqlite";
import { expect, test as run } from "bun:test";
import { join } from "node:path";
import { recover, watch } from "./adapter.ts";
import { request } from "./bridge.ts";
import { Journal } from "./journal.ts";
import { lab } from "./lab.ts";

const test = run.skipIf(process.platform !== "linux");

function expired(path: string, key: "high" | "until") {
	using db = new Database(path);
	db.run(`UPDATE custody SET value=json_set(value,'$.${key}',?)`, [
		Date.now() + (key === "high" ? 60000 : -5000),
	]);
}

function processRun(root: string, op: "recover" | "watch") {
	const script = `import {${op}} from ${JSON.stringify(join(import.meta.dir, "adapter.ts"))};
 const root=process.argv.at(-1);
 console.log((await ${op}({root,bridge:root+"/operator",primary:root+"/warren.db",socket:root+"/test.sock"})).status);`;
	return Bun.spawn([process.execPath, "--no-env-file", "-e", script, root], {
		stdout: "pipe",
		stderr: "pipe",
	});
}
test("the independent watchdog detects a killed owner and rejects a second process", async () => {
	using f = lab("wait");
	const child = processRun(f.site.root, "recover");
	try {
		const end = Date.now() + 4000;
		while (f.actions().length === 0 && Date.now() < end) await Bun.sleep(15);
		expect(f.actions()).toEqual(["withdraw"]);
		expect((await recover(f.site)).status).toBe("busy");
		expect((await watch(f.site)).status).toBe("guarded");
		child.kill("SIGKILL");
		await child.exited;
		const follow = processRun(f.site.root, "watch");
		expect(await follow.exited).toBe(0);
		expect(await new Response(follow.stdout).text()).toBe("stopped\n");
		expect(f.entry().phase).toBe("stopped");
		expect(f.actions()).toEqual(["withdraw", "watch", "isolate"]);
	} finally {
		if (child.exitCode === null) child.kill("SIGKILL");
		await child.exited;
	}
}, 12000);

for (const key of ["high", "until"] as const) {
	test(`a fresh watchdog fences a persisted ${key} violation without renewal`, async () => {
		using f = lab();
		const before = f.entry();
		expect((await watch(f.site)).status).toBe("guarded");
		expect(f.entry().until).toBe(before.until);
		expired(f.path("recovery.db"), key);
		expect((await watch(f.site)).status).toBe("stopped");
		expect(f.actions()).toEqual(["watch", "isolate"]);
		expect((await recover(f.site)).status).toBe("stopped");
	});
}
test("active diagnostic expiry isolates instead of starting again", async () => {
	using f = lab();
	await using api = await f.api();
	expect(api[Symbol.asyncDispose]).toBeFunction();
	expect((await recover(f.site)).status).toBe("reconnected");
	expired(f.path("recovery.db"), "until");
	expect((await watch(f.site)).status).toBe("stopped");
	expect(f.actions().at(-1)).toBe("isolate");
}, 12000);

test("a withdrawn lease cannot commit or affect other generations", () => {
	using f = lab();
	using journal = new Journal(f.site.root);
	const claimed = journal.claim();
	if (claimed === "busy" || "stop" in claimed) throw new Error();
	const id = claimed.generation;
	const other = crypto.randomUUID();
	expect(journal.fence(other)).toBeNull();
	expect(journal.settled(other, true)).toBe(false);
	expect(journal.read().phase).toBe("working");
	journal.fence(id);
	expect(() => journal.tick(id, "working", Date.now() + 100, f.link)).toThrow();
	expect(journal.settled(id, false)).toBe(false);
	expect(journal.settled(id, true)).toBe(false);
	expect(journal.read().phase).toBe("uncertain");
});

test("a hung bridge cannot outlive the request window", async () => {
	using f = lab("wait");
	using j = new Journal(f.site.root);
	j.claim();
	const entry = f.entry();
	const started = Date.now();
	await expect(request(f.site, { ...entry, until: started + 400 }, "withdraw")).rejects.toThrow();
	expect(Date.now() - started).toBeLessThan(1400);
});
