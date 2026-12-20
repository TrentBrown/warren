import { z } from "zod";
import { privateIp } from "../../../src/runtime/remote/https.ts";
import {
	contractSchema,
	imageReference,
	inputJson,
	transport,
} from "../../../src/runtime/remote/profile.ts";

const ip = z.string().refine(privateIp);
const relay = z.strictObject({
	contract: contractSchema,
	apiIp: ip,
	sshImage: imageReference("warren-forwarder"),
	tailImage: imageReference("warren-tailscale"),
	pullSecret: z.enum(["relay-pull-a", "relay-pull-b"]).optional(),
});
export type Relay = z.infer<typeof relay>;

function imageParent(ref: string) {
	return ref.slice(0, ref.lastIndexOf("/"));
}

export function parseRelay(input: string): Relay {
	const r = relay.parse(inputJson(input));
	const refs = [r.contract.init, r.contract.worker, r.sshImage, r.tailImage];
	if (
		r.apiIp === r.contract.callbackIp ||
		new Set(refs.map((s) => s.slice(-64))).size !== refs.length
	)
		throw new Error("Expected distinct addresses and images");
	// The two role-specific digest references must share one registry and parent path.
	if (r.pullSecret && imageParent(r.sshImage) !== imageParent(r.tailImage))
		throw new Error("Expected a common relay image source");
	return r;
}

// Client inputs are public too. Key locations are fixed by the operator layout.
export function parseClient(input: string) {
	return transport.parse(inputJson(input));
}

export async function printOffline(build: (input: string) => unknown) {
	try {
		if (process.argv.length !== 2) throw new Error("Unexpected arguments");
		console.log(JSON.stringify(build(await Bun.stdin.text()), null, 2));
	} catch {
		console.error("Invalid public relay input or arguments");
		process.exitCode = 1;
	}
}
