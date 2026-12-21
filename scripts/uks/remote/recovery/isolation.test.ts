import { Database } from "bun:sqlite";
import { expect, test as run } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { scope } from "../../../../src/runtime/remote/profile.ts";
import { verifyReturn } from "../../../../src/runtime/remote/relay/callback.ts";
import { channel, exchange } from "../../../../src/runtime/remote/relay/channel.ts";
import { recover, watch } from "./adapter.ts";
import { lab } from "./lab.ts";

type Fixture = ReturnType<typeof lab>;
const test = run.skipIf(process.platform !== "linux");
function physical(f: Fixture) {
	using db = new Database(f.path("recovery.db"), { readonly: true });
	const r = db.query<{ value: string }, []>("SELECT value FROM site").get();
	return JSON.parse(r?.value ?? "{}");
}
for (const fail of [false, true]) {
	test(`retired primary requires protected rollback, failure ${fail}`, async () => {
		using f = lab("unfenced");
		f.save("rollback", !fail);
		const result = await recover(f.site);
		expect(f.actions()).toEqual(["withdraw", "hold", "retire", "observe", "isolate"]);
		expect(result.status).toBe(fail ? "cleanup-unconfirmed" : "stopped");
		expect(physical(f)).toMatchObject({
			held: fail,
			local: fail ? "stopped" : "restored",
			isolated: true,
		});
		expect((await watch(f.site)).status).toBe(fail ? "cleanup-unconfirmed" : "stopped");
		expect(f.actions().filter((x) => x === "isolate")).toHaveLength(1);
	}, 10000);
}
function loseBackend(f: Fixture) {
	f.save("observation", { ...f.read("observation"), owners: [] });
}
for (const action of ["install", "publish", "release"]) {
	test(`backend vanishes during ${action}`, async () => {
		using f = lab(`slow-${action}`);
		await using api = await f.api();
		expect(api[Symbol.asyncDispose]).toBeFunction();
		const pending = recover(f.site);
		const until = Date.now() + 7000;
		while (!f.actions().includes(action) && Date.now() < until) await Bun.sleep(10);
		expect(f.actions()).toContain(action);
		loseBackend(f);
		expect((await pending).status).toBe("stopped");
		expect(existsSync(f.path("evidence"))).toBe(false);
		expect(physical(f)).toMatchObject({ isolated: true, local: "restored", held: false });
	}, 15000);
}
async function access(f: Fixture) {
	const profile = f.read("stage").primary;
	const api = channel("api", profile.link, profile.apiKey, f.site.socket);
	const code = `import {forward} from ${JSON.stringify(join(import.meta.dir, "fixture-return.ts"))};const {root,link,data}=await Bun.stdin.json();console.log(JSON.stringify(forward(root,link,data)))`;
	const read = await exchange(api, { op: "read" }, 3000).then(
		() => true,
		() => false,
	);
	const returned = await verifyReturn(profile, async (path, token) => {
		const input = {
			root: f.site.root,
			link: profile.link,
			data: { path, token, scope: scope(profile.link) },
		};
		const proc = Bun.spawn([process.execPath, "--no-env-file", "-e", code], {
			stdin: new Blob([JSON.stringify(input)]),
			stdout: "pipe",
			stderr: "ignore",
		});
		if ((await proc.exited) !== 0) throw new Error("Refused");
		return JSON.parse(await new Response(proc.stdout).text());
	}).then(
		() => true,
		() => false,
	);
	return { read, returned };
}
for (const change of ["lapse", "drift"]) {
	test(`both paths refuse the retired session after ${change} before watch and after cleanup`, async () => {
		using f = lab();
		await using api = await f.api();
		expect(api[Symbol.asyncDispose]).toBeFunction();
		expect((await recover(f.site)).status).toBe("reconnected");
		expect(await access(f)).toEqual({ read: true, returned: true });
		if (change === "lapse") f.save("site-clock", 2000);
		else loseBackend(f);
		await Bun.sleep(200);
		expect(await access(f)).toEqual({ read: false, returned: false });
		expect(existsSync(f.path("evidence"))).toBe(false);
		expect((await watch(f.site)).status).toBe("stopped");
		expect(await access(f)).toEqual({ read: false, returned: false });
		expect(physical(f)).toMatchObject({
			isolated: true,
			released: true,
			held: false,
			local: "running",
		});
	}, 15000);
}
