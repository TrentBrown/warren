import { podNameForRun } from "../../../src/runtime/k8s/pod-name.ts";
import { namespace } from "../../../src/runtime/remote/pod.ts";
import { loadProfile, type RelayLink } from "../../../src/runtime/remote/profile.ts";
import { channel, exchange } from "../../../src/runtime/remote/relay/channel.ts";

// Operator qualification only. No profile updates, evidence writes, pod bodies
// on stdout or alternative endpoints. An existing pod requires reconciliation.
export async function verifyApi(link: RelayLink, key: string, socket?: string) {
	if (link.expiresAt <= Date.now()) throw new Error("Credential expired");
	const response = await exchange(channel("api", link, key, socket), { op: "read" }, 6500);
	if (response === null) return "Named API read verified. The requested pod was not found.";
	const pod = response as {
		apiVersion?: string;
		kind?: string;
		metadata?: { name?: string; namespace?: string; uid?: string };
	};
	if (
		pod?.apiVersion !== "v1" ||
		pod.kind !== "Pod" ||
		!pod.metadata?.uid ||
		pod.metadata.name !== podNameForRun(link.contract.runId) ||
		pod.metadata.namespace !== namespace
	)
		throw new Error("Unexpected identity");
	return "Named API read verified. A pod exists. Keep admission locked and reconcile it.";
}

if (import.meta.main) {
	try {
		if (process.argv.length !== 2) throw new Error();
		const profile = loadProfile(process.env.WARREN_REMOTE_WORKER_PROFILE, true);
		if (!profile || !("mode" in profile)) throw new Error();
		console.log(await verifyApi(profile.link, profile.apiKey));
	} catch {
		console.error("Named API read unverified. Keep admission locked.");
		process.exitCode = 1;
	}
}
