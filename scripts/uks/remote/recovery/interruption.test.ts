import { expect, test as run } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { scope } from "../../../../src/runtime/remote/profile.ts";
import { recover, watch } from "./adapter.ts";
import { guardFixture } from "./fixture-custody.ts";
import { lab } from "./lab.ts";

const test = run.skipIf(process.platform !== "linux");
type Lab = ReturnType<typeof lab>;
function seed(f: Lab, id = scope(f.link)) {
	const prior = {
		evidence: { scope: id, checks: { api: { result: "healthy", at: Date.now() } } },
		validBefore: Date.now() + 20000,
	};
	f.save("evidence", prior);
	return prior;
}
for (const initial of [false, true]) {
	test(`missed supervision removes prior status before loss, initial watch ${initial}`, async () => {
		using f = lab();
		seed(f);
		if (initial) expect((await watch(f.site)).status).toBe("guarded");
		f.save("site-clock", 2000);
		guardFixture(f.path("recovery.db"), f.entry().generation);
		const before = existsSync(f.path("evidence"));
		const result = await watch(f.site);
		expect([before, existsSync(f.path("evidence")), result.status]).toEqual([
			false,
			false,
			"stopped",
		]);
		expect(f.actions()).not.toContain("retire");
	});
}
test("without exclusion only the matching prior report is withdrawn", async () => {
	using f = lab();
	seed(f);
	f.save("interlock", false);
	const result = await recover(f.site);
	expect(f.actions()).toEqual(["withdraw", "isolate"]);
	expect(existsSync(f.path("evidence"))).toBe(false);
	expect(result.status).toBe("stopped");
});
for (const change of ["scope", "registration", "pins"]) {
	test(`uncorroborated prior status survives a mismatch in ${change}`, async () => {
		using f = lab();
		const prior = seed(f, change === "scope" ? "c".repeat(64) : scope(f.link));
		expect((await watch(f.site)).status).toBe("guarded");
		if (change === "registration")
			f.save("registration", { generation: crypto.randomUUID(), approved: f.pins });
		if (change === "pins")
			f.save("pins", { ...f.pins, previous: { ...f.link, session: crypto.randomUUID() } });
		f.save("site-clock", 5000);
		guardFixture(f.path("recovery.db"), f.entry().generation);
		expect((await watch(f.site)).status).toBe("cleanup-unconfirmed");
		expect(f.read("evidence")).toEqual(prior);
	});
}

// Only the disposable bridge child sees this filesystem hook. Force an
// uncatchable exit after the real file write and before SQLite can commit.
function interrupt(f: Lab, replace: boolean, loseHelper = false) {
	const source = `#!${process.execPath} --no-env-file
import {mock} from "bun:test";
import * as fs from "node:fs";
const write=fs.writeFileSync;
mock.module("node:fs",()=>({...fs,writeFileSync(file,data,options){
 write(file,data,options);
 if(file===${JSON.stringify(f.path("evidence"))}){
 write(${JSON.stringify(f.path("exposed"))},JSON.stringify(JSON.parse(fs.readFileSync(file,"utf8"))));
 if(${replace})write(file,JSON.stringify({...JSON.parse(data),validBefore:1}));
 if(${loseHelper})fs.chmodSync(process.argv[1],0o600);
 process.kill(process.pid,"SIGKILL");
 }
}}));
const {serveFixture}=await import(${JSON.stringify(join(import.meta.dir, "fixture-bridge.ts"))});
await serveFixture(process.argv[1]);
`;
	writeFileSync(f.site.bridge, source);
}
for (const replace of [false, true]) {
	test(`crash during publication cleans only the exact exposed report, replaced ${replace}`, async () => {
		using f = lab();
		interrupt(f, replace);
		await using api = await f.api();
		expect(api[Symbol.asyncDispose]).toBeFunction();
		const result = await recover(f.site);
		const exposed = f.read("exposed");
		expect(exposed.evidence.scope).toBe(scope(f.read("stage").primary.link));
		expect(exposed.validBefore).toBeGreaterThan(Date.now());
		expect(f.actions().slice(-2)).toEqual(["publish", "isolate"]);
		expect(existsSync(f.path("evidence"))).toBe(replace);
		expect(result.status).toBe(replace ? "cleanup-unconfirmed" : "stopped");
		if (replace) expect(f.read("evidence")).toEqual({ ...exposed, validBefore: 1 });
		expect((await watch(f.site)).status).toBe(replace ? "cleanup-unconfirmed" : "stopped");
	}, 15000);
}

test("independent guard withdraws a crashed publication through expiry without the helper", async () => {
	using f = lab();
	interrupt(f, false, true);
	await using api = await f.api();
	expect(api[Symbol.asyncDispose]).toBeFunction();
	f.save("observation", { ...f.read("observation"), deviceValidUntil: Date.now() + 5000 });
	expect((await recover(f.site)).status).toBe("cleanup-unconfirmed");
	expect(f.actions().at(-1)).toBe("publish");
	const report = f.read("exposed");
	expect(report.evidence.scope).toBe(scope(f.read("stage").primary.link));
	guardFixture(f.path("recovery.db"), f.entry().generation);
	const early = existsSync(f.path("evidence"));
	await Bun.sleep(Math.max(0, report.validBefore - Date.now() + 120));
	expect((await watch(f.site)).status).toBe("cleanup-unconfirmed");
	expect([early, existsSync(f.path("evidence"))]).toEqual([false, false]);
}, 15000);

test("a second cleanup cannot reuse prior authority on a fresh report", async () => {
	using f = lab();
	seed(f);
	expect((await watch(f.site)).status).toBe("guarded");
	f.save("site-clock", 2000);
	guardFixture(f.path("recovery.db"), f.entry().generation);
	expect(existsSync(f.path("evidence"))).toBe(false);
	const replacement = seed(f);
	expect((await watch(f.site)).status).toBe("cleanup-unconfirmed");
	expect(f.read("evidence")).toEqual(replacement);
});
