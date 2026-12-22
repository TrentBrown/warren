import { expect, test as run } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { recover, watch } from "./adapter.ts";
import { lab } from "./lab.ts";

const test = run.skipIf(process.platform !== "linux");
async function until(done: () => boolean) {
	const end = Date.now() + 4000;
	while (!done() && Date.now() < end) await Bun.sleep(10);
	expect(done()).toBe(true);
}
test("suspended owner loses custody before expiry and cannot resume work", async () => {
	using f = lab("wait");
	const command = `import{recover} from ${JSON.stringify(join(import.meta.dir, "adapter.ts"))};console.log((await recover(${JSON.stringify(f.site)})).status)`;
	const child = Bun.spawn([process.execPath, "--no-env-file", "-e", command], {
		stdout: "pipe",
		stderr: "pipe",
	});
	try {
		await until(() => f.actions().includes("withdraw"));
		process.kill(child.pid, "SIGSTOP");
		await until(() => readFileSync(`/proc/${child.pid}/stat`, "utf8").includes(") T "));
		expect((await watch(f.site)).status).toBe("stopped");
		process.kill(child.pid, "SIGCONT");
		expect(await child.exited).toBe(0);
		expect(await new Response(child.stdout).text()).toBe("stopped\n");
		expect(f.actions()).toEqual(["withdraw", "isolate"]);
	} finally {
		if (child.exitCode === null) child.kill("SIGKILL");
		await child.exited;
	}
}, 15000);

for (const mode of ["wrong-node", "wrong-tls"]) {
	test(`disposable verifier refuses ${mode} before publication`, async () => {
		using f = lab(mode);
		await using listener = await f.api();
		expect(listener[Symbol.asyncDispose]).toBeFunction();
		expect((await recover(f.site)).status).toBe("stopped");
		expect(f.actions()).toContain("return");
		expect(f.actions()).not.toContain("publish");
		expect(existsSync(f.path("received"))).toBe(false);
	}, 12000);
}
test("missed supervision independently removes evidence before a late watch", async () => {
	using f = lab();
	await using listener = await f.api();
	expect(listener[Symbol.asyncDispose]).toBeFunction();
	expect((await watch(f.site)).status).toBe("guarded");
	expect((await recover(f.site)).status).toBe("reconnected");
	expect(existsSync(f.path("evidence"))).toBe(true);
	f.save("site-clock", 900);
	expect((await watch(f.site)).status).toBe("guarded");
	f.save("site-clock", 1100);
	await Bun.sleep(150);
	expect(existsSync(f.path("evidence"))).toBe(true);
	f.save("site-clock", 5000);
	await until(() => !existsSync(f.path("evidence")));
	expect(f.entry().until).toBeGreaterThan(Date.now());
	expect((await watch(f.site)).status).toBe("stopped");
	expect(f.entry().phase).toBe("stopped");
	expect(f.actions().at(-1)).toBe("isolate");
}, 15000);
