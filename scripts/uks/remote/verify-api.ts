import { z } from "zod";
import { loadProfile, type ServiceLink } from "../../../src/runtime/remote/profile.ts";
import { channel, exchange } from "../../../src/runtime/remote/relay/channel.ts";

// Operator qualification only. No profile updates, evidence writes, pod bodies
// on stdout or alternative endpoints. An existing pod requires reconciliation.
export async function verifyApi(link: ServiceLink, key: string, socket?: string) {
	if (link.expiresAt <= Date.now()) throw new Error("Credential expired");
	const response = await exchange(channel("api", link, key, socket), { op: "read" }, 6500);
	if (link.expiresAt <= Date.now()) throw new Error("Credential expired");
	const { present } = z.strictObject({ present: z.boolean() }).parse(response);
	if (!present) return "Named API read verified. The requested pod was not found.";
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
