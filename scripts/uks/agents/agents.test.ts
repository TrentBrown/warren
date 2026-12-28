import { expect, test } from "bun:test";

if (process.platform === "linux") {
	for (const suite of [
		"test_sessions",
		"test_adapters",
		"test_protocol",
		"test_recovery",
		"test_cluster",
		"test_terminal",
	]) {
		test(`supervised UKS agents: ${suite}`, () => {
			const result = Bun.spawnSync(["python3", "-IB", `scripts/uks/agents/${suite}.py`], {
				timeout: 25000,
			});
			if (result.exitCode !== 0) throw Error(result.stderr.toString());
			expect(result.stderr.toString()).toContain("OK");
		}, 30000);
	}
}
