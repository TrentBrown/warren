import { Database } from "bun:sqlite";
import { expect, test as run } from "bun:test";
import { recover, watch } from "./adapter.ts";
import { lab } from "./lab.ts";

const test = run.skipIf(process.platform !== "linux");
function state(f: ReturnType<typeof lab>) {
	using db = new Database(f.path("recovery.db"), { readonly: true });
	return JSON.parse(db.query<{ value: string }, []>("SELECT value FROM site").get()?.value ?? "{}");
}
for (const action of ["loss", "watch"]) {
	test(`refuse stale prior scope before ${action} affects any service`, async () => {
		using f = lab();
		f.save("evidence", "independent-site");
		f.save("pins", { ...f.pins, previous: { ...f.link, session: crypto.randomUUID() } });
		const result = action === "loss" ? await recover(f.site) : await watch(f.site);
		expect(result.status).toBe("cleanup-unconfirmed");
		expect(f.actions()).toEqual([action === "loss" ? "withdraw" : "watch", "isolate"]);
		expect(f.read("evidence")).toBe("independent-site");
		expect(f.entry().phase).toBe("uncertain");
	}, 10000);
}
test("physical hold loss leaves the new running primary untouched", async () => {
	using f = lab("lost");
	expect((await recover(f.site)).status).toBe("stopped");
	expect(f.actions().at(-2)).toBe("health");
	expect(state(f)).toMatchObject({ held: false, local: "running", isolated: true });
}, 10000);
for (const action of ["retire", "install", "publish", "release"]) {
	test(`independent interlock revoked during ${action} prevents further primary changes`, async () => {
		using f = lab(`slow-${action}`);
		await using api = await f.api();
		expect(api[Symbol.asyncDispose]).toBeFunction();
		const pending = recover(f.site);
		const until = Date.now() + 7000;
		while (!f.actions().includes(action) && Date.now() < until) await Bun.sleep(10);
		expect(f.actions()).toContain(action);
		const before = state(f);
		f.save("interlock", false);
		expect((await pending).status).toBe(action === "install" ? "cleanup-unconfirmed" : "stopped");
		expect(state(f)).toMatchObject({ held: false, local: before.local, isolated: true });
		expect(f.actions().slice(-2)).toEqual([action, "isolate"]);
	}, 15000);
}
