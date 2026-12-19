import { createPrivateKey, X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { workerApi } from "../client.ts";
import { callbackPort } from "../pod.ts";
import { channelKey, inputJson, linkSchema } from "../profile.ts";
import { operations } from "./api.ts";
import { callbackProxy } from "./callback.ts";
import { channel, listen } from "./channel.ts";

const serviceSchema = z.discriminatedUnion("role", [
	z.strictObject({
		role: z.literal("api"),
		link: linkSchema,
		apiKey: channelKey,
		apiToken: z
			.string()
			.min(16)
			.max(8192)
			.regex(/^[a-zA-Z0-9._~-]+$/),
	}),
	z.strictObject({
		role: z.literal("callback"),
		link: linkSchema,
		callbackKey: channelKey,
		cert: z.string(),
		key: z.string(),
	}),
]);
export function serviceConfig(role: string | undefined, input: string) {
	const config = serviceSchema.parse(inputJson(input));
	if (config.role !== role) throw new Error("Unexpected service identity");
	if (config.role === "callback") {
		const cert = new X509Certificate(config.cert);
		if (
			cert.ca ||
			!cert.checkPrivateKey(createPrivateKey(config.key)) ||
			!cert.checkIP(config.link.contract.callbackIp) ||
			!cert.verify(new X509Certificate(config.link.contract.callbackCa).publicKey) ||
			Date.parse(cert.validTo) <= Date.now() ||
			Date.parse(cert.validFrom) > Date.now()
		)
			throw new Error("Invalid callback identity");
	}
	return config;
}

export async function serve(config: ReturnType<typeof serviceConfig>) {
	const { link } = config;
	if (config.role === "api") {
		const api = workerApi({ ...link, apiToken: config.apiToken });
		return listen(channel("api", link, config.apiKey), operations(link, api));
	}
	return Bun.serve({
		hostname: link.contract.callbackIp,
		port: callbackPort,
		tls: { cert: config.cert, key: config.key },
		maxRequestBodySize: 32768,
		idleTimeout: 25,
		development: false,
		fetch: callbackProxy(link.contract.runId, channel("callback", link, config.callbackKey)),
		error: () => new Response(null, { status: 403 }),
	});
}

if (import.meta.main) {
	try {
		if (process.argv.length !== 3) throw new Error();
		await serve(
			serviceConfig(process.argv[2], readFileSync("/etc/warren-relay/service.json", "utf8")),
		);
	} catch {
		console.error("Relay service could not start. Check the role, identity and local policy.");
		process.exitCode = 1;
	}
}
