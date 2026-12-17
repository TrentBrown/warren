import { join } from "node:path";
import { inspectAutoscaler } from "./autoscaler.ts";
import { prepare } from "./pilot/files.ts";
import { profile } from "./pilot/profile.ts";
import { readPlan, renderExample } from "./render.ts";

// Mock plans only. This address exercises public address validation.
// It does not designate an operator and must never be used to grant access.
export const sample = profile.parse({
	name: "mock-pilot",
	operator: "8.8.8.8/32",
	subnet: "172.25.90.0/24",
	owner: "fixture",
	registryUser: "operator",
	revision: "a".repeat(40),
	gitName: "Example Operator",
	gitEmail: "sample@example.invalid",
	maxSpendUsdCents: 2500,
	maxMinutes: 90,
	stopOwner: "Example Operator",
	stateDirectory: "/private/pilot/state",
	backupReference: "vault-12",
	restoreReference: "exercise-14",
	inUse: { cores: 4, memory: 4096, public_ipv4: 1, managed_kubernetes: 1, routers: 1, networks: 1 },
});

if (import.meta.main) {
	const root = process.argv[2];
	if (!root) throw Error("Missing mock plan directory");
	if (root === "--check-addons") {
		const plan = readPlan(await Bun.stdin.text(), 3);
		const { addons } = renderExample(plan);
		console.log("Pilot autoscaler", inspectAutoscaler(addons, 3));
	} else {
		prepare(sample, join(root, "pilot"));
	}
}
