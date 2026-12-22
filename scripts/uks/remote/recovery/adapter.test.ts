import { Database } from "bun:sqlite";
import { expect, test as run } from "bun:test";
import { chmodSync, existsSync, readFileSync, symlinkSync, unlinkSync } from "node:fs";
import { relayConfig, scope } from "../../../../src/runtime/remote/profile.ts";
import { hostLayout } from "../host.ts";
import { recover, watch } from "./adapter.ts";
import { idle } from "./idle.ts";
import { arm, Journal } from "./journal.ts";
import { lab } from "./lab.ts";

const test = run.skipIf(process.platform !== "linux");

test("rebind the confirmed peer, verify both diagnostics and commit only scoped timestamps", async () => {
	using f = lab();
	await using listener = await f.api();
	expect(listener[Symbol.asyncDispose]).toBeFunction();
	const result = await recover(f.site);
	expect(result.status).toBe("reconnected");
	if (result.status !== "reconnected") throw new Error(f.actions().join(","));
	const { primary, api, callback, layout } = f.read("stage");
	const profile = relayConfig(primary, "fixture");
	expect(profile.session).not.toBe(f.link.session);
	expect(profile.node).toBe(8);
	expect(profile.backend).toBe(f.pod.uid);
	expect(layout).toEqual(hostLayout(JSON.stringify(profile.link)));
	expect(api).toEqual({ role: "api", link: primary.link, apiKey: profile.apiKey });
	expect(callback).toEqual({
		role: "callback",
		link: primary.link,
		callbackKey: profile.callbackKey,
	});
	expect(f.actions()).toEqual([
		"withdraw",
		"hold",
		"retire",
		"observe",
		"observe",
		"install",
		"health",
		"return",
		"observe",
		"health",
		"publish",
		"release",
		"watch",
	]);
	expect(readFileSync(f.path("received"), "utf8")).toBe("GET");
	const { evidence, validBefore } = f.read("evidence");
	expect(evidence.scope).toBe(scope(profile.link));
	expect(result.scope).toBe(evidence.scope);
	expect(Object.keys(evidence.checks)).toEqual(["api", "fixture"]);
	expect(validBefore).toBe(result.validBefore);
	expect(validBefore).toBeLessThanOrEqual(Date.now() + 30001);
	const entry = f.entry();
	expect(entry.pins.previous).toEqual(primary.link);
	expect(entry.phase).toBe("active");
	for (const key of [primary.apiKey, primary.callbackKey, primary.diagnosticKey])
		expect(readFileSync(f.path("recovery.db")).includes(key)).toBe(false);
	expect(await watch(f.site)).toEqual({ status: "guarded" });
	expect(f.entry().until).toBe(validBefore);
	expect(await recover(f.site)).toEqual({ status: "stopped" });
	expect(f.actions().at(-1)).toBe("isolate");
}, 15000);

test("idle check reads the primary without editing historical rows", () => {
	using f = lab();
	const path = f.site.primary;
	const initial = readFileSync(path);
	expect(idle(path)).toBe(true);
	expect(readFileSync(path)).toEqual(initial);
	using db = new Database(path);
	for (const table of ["plan_runs", "triggers", "run_inbox", "run_steers"]) {
		db.run(`INSERT INTO ${table} VALUES('pending')`);
		expect(idle(path)).toBe(false);
		db.run(`DELETE FROM ${table}`);
	}
	for (const value of ["queued", "running", "unknown", null]) {
		db.run("UPDATE runs SET state=?", [value]);
		expect(idle(path)).toBe(false);
	}
	db.run("UPDATE runs SET state='failed', worker_id='unresolved'");
	expect(idle(path)).toBe(false);
});

for (const mode of [
	"busy",
	"unfenced",
	"lost",
	"drift",
	"present",
	"bad-proof",
	"late",
	"uncertain",
	"wrong",
	"malformed",
	"noise",
	"too-big",
	"fail",
	"pending",
]) {
	test(`refuse recovery on ${mode} and retire only this generation`, async () => {
		using f = lab(mode);
		await using listener = await f.api();
		expect(listener[Symbol.asyncDispose]).toBeFunction();
		if (mode === "pending") {
			using db = new Database(f.site.primary);
			db.run("INSERT INTO runs VALUES ('queued',NULL)");
		}
		const result = await recover(f.site);
		expect(result.status).toBe(mode === "uncertain" ? "cleanup-unconfirmed" : "stopped");
		expect(f.actions().at(-1)).toBe("isolate");
		if (mode === "busy" || mode === "pending")
			expect(f.actions()).toEqual(["withdraw", "hold", "isolate"]);
		if (mode === "unfenced") expect(f.actions()).not.toContain("install");
		if (mode === "present") expect(f.actions()).not.toContain("return");
		if (mode === "bad-proof") expect(f.actions()).toContain("return");
		if (mode !== "late") expect(f.actions()).not.toContain("publish");
		else {
			expect(f.actions()).toContain("publish");
			expect(f.actions()).not.toContain("release");
		}
		expect(existsSync(f.path("evidence"))).toBe(false);
		if (mode === "uncertain") {
			expect(f.entry().phase).toBe("uncertain");
			expect((await recover(f.site)).status).toBe("cleanup-unconfirmed");
		}
	}, 12000);
}

test("untrusted executable or primary cannot authorize restart", async () => {
	using f = lab();
	chmodSync(f.site.bridge, 0o722);
	expect((await recover(f.site)).status).toBe("cleanup-unconfirmed");
	expect(f.actions()).toEqual([]);
	using other = lab();
	unlinkSync(other.site.primary);
	expect((await recover(other.site)).status).toBe("stopped");
	expect(existsSync(other.site.primary)).toBe(false);
	expect(other.actions()).not.toContain("retire");
});
test("refuse reinitialization and state substitution", () => {
	using f = lab();
	expect(() => arm(f.site.root, JSON.stringify(f.pins))).toThrow();
	expect(() => arm(f.site.root, JSON.stringify({ ...f.pins, admit: true }))).toThrow();
	chmodSync(f.path("recovery.db"), 0o644);
	expect(() => new Journal(f.site.root)).toThrow();
	unlinkSync(f.path("recovery.db"));
	symlinkSync(f.site.primary, f.path("recovery.db"));
	expect(() => new Journal(f.site.root)).toThrow();
});
