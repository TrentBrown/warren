import { Database } from "bun:sqlite";
import { expect, test as run } from "bun:test";
import { existsSync, unlinkSync } from "node:fs";
import { recover, watch } from "./adapter.ts";
import { lab } from "./lab.ts";

const test = run.skipIf(process.platform !== "linux");
function fenced(f: ReturnType<typeof lab>) {
	using db = new Database(f.path("recovery.db"), { readonly: true });
	return JSON.parse(db.query<{ value: string }, []>("SELECT value FROM site").get()?.value ?? "{}")
		.fenced;
}
test("missing pins withdraw the bound publication through expiry and late watch", async () => {
	using f = lab();
	await using api = await f.api();
	expect(api[Symbol.asyncDispose]).toBeFunction();
	f.save("observation", { ...f.read("observation"), deviceValidUntil: Date.now() + 5000 });
	expect((await recover(f.site)).status).toBe("reconnected");
	const until = f.read("evidence").validBefore;
	unlinkSync(f.path("pins"));
	await Bun.sleep(300);
	const early = existsSync(f.path("evidence"));
	await Bun.sleep(Math.max(0, until - Date.now() + 120));
	const expired = existsSync(f.path("evidence"));
	expect((await watch(f.site)).status).toBe("cleanup-unconfirmed");
	expect([early, expired, existsSync(f.path("evidence"))]).toEqual([false, false, false]);
	expect(fenced(f)).toBe(true);
}, 15000);
test("explicit isolation revokes the original publication even if registration disappears", async () => {
	using f = lab();
	{
		await using api = await f.api();
		expect(api[Symbol.asyncDispose]).toBeFunction();
		expect((await recover(f.site)).status).toBe("reconnected");
	}
	unlinkSync(f.path("registration"));
	expect((await recover(f.site)).status).toBe("cleanup-unconfirmed");
	expect(existsSync(f.path("evidence"))).toBe(false);
	expect(fenced(f)).toBe(true);
}, 12000);
test("a changed publication survives withdrawal by the old generation", async () => {
	using f = lab();
	await using api = await f.api();
	expect(api[Symbol.asyncDispose]).toBeFunction();
	expect((await recover(f.site)).status).toBe("reconnected");
	const newer = { evidence: { scope: "d".repeat(64) }, validBefore: Date.now() + 10000 };
	f.save("evidence", newer);
	await Bun.sleep(200);
	expect(existsSync(f.path("evidence"))).toBe(true);
	expect((await watch(f.site)).status).toBe("cleanup-unconfirmed");
	expect(f.read("evidence")).toEqual(newer);
	expect(fenced(f)).toBe(true);
}, 12000);
