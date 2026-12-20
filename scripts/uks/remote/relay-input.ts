import { isIPv4 } from "node:net";
import { parseDocument } from "yaml";
import { z } from "zod";
import { privateIp } from "../../../src/runtime/remote/https.ts";
import { contractSchema, imageReference } from "../../../src/runtime/remote/profile.ts";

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
const client = z.strictObject({
	apiIp: ip,
	callbackIp: ip,
	podIp: ip,
	peer: z.string().refine((v) => isIPv4(v) && /^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(v)),
});
export function parseClient(input: string) {
	const c = client.parse(inputJson(input));
	if (new Set([c.apiIp, c.callbackIp, c.podIp]).size !== 3)
		throw new Error("Expected distinct pod and Service addresses");
	return c;
}

function inputJson(input: string): unknown {
	const value: unknown = JSON.parse(input);
	// Preserve JSON semantics while detecting duplicate members, including escaped spellings.
	if (parseDocument(input, { schema: "json", uniqueKeys: true, logLevel: "error" }).errors.length)
		throw new Error("Ambiguous input");
	return value;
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
