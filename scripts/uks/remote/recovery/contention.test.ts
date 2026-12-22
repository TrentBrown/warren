import { expect, test as run } from "bun:test";
import { existsSync } from "node:fs";
import { recover, watch } from "./adapter.ts";
import { request } from "./bridge.ts";
import { Journal } from "./journal.ts";
import { lab } from "./lab.ts";

const test = run.skipIf(process.platform !== "linux");

test("claim records contention without a later read and drain is single use", () => {
	using f = lab();
	using j = new Journal(f.site.root);
	const id = f.entry().generation;
	j.claim();
	expect(j.claim()).toBe("busy");
	expect(j.fence(id)).not.toBeNull();
	expect(j.fence(id)).toBeNull();
});
test("never repeat an issued isolation even before confirmation", () => {
	using f = lab();
	using j = new Journal(f.site.root);
	const id = f.entry().generation;
	expect(j.fence(id)).not.toBeNull();
	expect(j.fence(id)).toBeNull();
	expect(j.settled(id, true)).toBe(true);
});
test("bridge refuses install after the fence", async () => {
	using f = lab();
	using j = new Journal(f.site.root);
	j.claim();
	const old = j.read();
	j.fence(old.generation);
	await expect(request(f.site, old, "install", { fixture: true })).rejects.toThrow();
	expect(existsSync(f.path("stage"))).toBe(false);
});
test("stale isolation leaves a successor alone", async () => {
	using f = lab();
	f.save("evidence", "new");
	const old = { ...f.entry(), generation: crypto.randomUUID() };
	await expect(request(f.site, old, "isolate")).rejects.toThrow();
	expect(f.read("evidence")).toBe("new");
});
test("release only follows durable binding", async () => {
	using f = lab();
	await using api = await f.api();
	expect(api[Symbol.asyncDispose]).toBeFunction();
	expect((await recover(f.site)).status).toBe("reconnected");
	expect(f.actions().slice(-3)).toEqual(["publish", "release", "watch"]);
	expect(await watch(f.site)).toEqual({ status: "guarded" });
}, 12000);

async function started(f: ReturnType<typeof lab>, action: string) {
	const end = Date.now() + 4000;
	while (!f.actions().includes(action) && Date.now() < end) await Bun.sleep(10);
	expect(f.actions()).toContain(action);
}
test("watch rechecks the actual phase after concurrent acquisition", async () => {
	using f = lab("slow-watch");
	using j = new Journal(f.site.root);
	const pending = watch(f.site);
	await started(f, "watch");
	j.claim();
	expect((await pending).status).toBe("guarded");
	expect(f.actions()).toEqual(["watch", "watch"]);
	expect(f.entry().phase).toBe("working");
}, 10000);
test("watch cannot accept a clock below an observed bridge completion", () => {
	using f = lab();
	using j = new Journal(f.site.root);
	const row = j.read();
	expect(() => j.tick(row.generation, "watch", undefined, undefined, Date.now() + 5000)).toThrow();
	expect(j.read().phase).toBe("draining");
});
test("overlapping watchdogs issue only one isolation", async () => {
	using f = lab("slow-isolate");
	using j = new Journal(f.site.root);
	const row = j.read();
	expect(() => j.tick(row.generation, "watch", Date.now() - 1)).toThrow();
	const pending = watch(f.site);
	await started(f, "isolate");
	expect((await watch(f.site)).status).toBe("cleanup-unconfirmed");
	expect((await pending).status).toBe("stopped");
	expect(f.actions()).toEqual(["isolate"]);
}, 10000);
for (const action of ["install", "publish"]) {
	test(`delayed ${action} cannot change service state after a drain`, async () => {
		using f = lab(`slow-${action}`);
		await using api = await f.api();
		expect(api[Symbol.asyncDispose]).toBeFunction();
		const pending = recover(f.site);
		await started(f, action);
		using j = new Journal(f.site.root);
		const row = j.read();
		expect(() => j.tick(row.generation, "watch", Date.now() - 1)).toThrow();
		expect((await watch(f.site)).status).toBe("stopped");
		expect((await pending).status).toBe("stopped");
		expect(existsSync(f.path(action === "install" ? "stage" : "evidence"))).toBe(false);
		expect(f.actions()).not.toContain("release");
		expect(f.actions().filter((x) => x === "isolate")).toHaveLength(1);
	}, 12000);
}
test("lost release reply preserves the binding for isolation", async () => {
	using f = lab("lost-release");
	await using api = await f.api();
	expect(api[Symbol.asyncDispose]).toBeFunction();
	expect((await recover(f.site)).status).toBe("stopped");
	expect(f.actions().slice(-3)).toEqual(["publish", "release", "isolate"]);
	expect(f.entry().pins.previous).toEqual(f.read("stage").primary.link);
	expect(existsSync(f.path("evidence"))).toBe(false);
}, 12000);
