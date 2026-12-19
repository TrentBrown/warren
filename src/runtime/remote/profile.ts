import { createHash, X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { isIPv4 } from "node:net";
import { parseDocument } from "yaml";
import { z } from "zod";
import { isId } from "../../core/ids.ts";
import { privateIp } from "./https.ts";

const ip = z.string().refine(privateIp);
export function imageReference(role: string) {
	return z
		.string()
		.max(255)
		.regex(
			/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}\/(?:[a-z0-9]+(?:[-._][a-z0-9]+)*\/)*[a-z0-9-]+@sha256:[a-f0-9]{64}$/,
		)
		.refine((v) => v.includes(`/${role}@`));
}
const certificate = z
	.string()
	.max(8192)
	.refine((v) => {
		if (!/^-----BEGIN CERTIFICATE-----\n[A-Za-z0-9+/=\n]+-----END CERTIFICATE-----\n?$/.test(v))
			return false;
		try {
			return new X509Certificate(v).ca;
		} catch {
			return false;
		}
	});
// Public inputs for offline policy generation. No identity material in the render.
export const contractSchema = z
	.object({
		runId: z.string().refine((v) => isId("run", v)),
		base: z.string().regex(/^[a-f0-9]{40}$/),
		init: imageReference("warren-workspace-init"),
		worker: imageReference("warren-synthetic"),
		callbackIp: ip,
		callbackCa: certificate,
	})
	.strict()
	.refine((v) => v.init.slice(-64) !== v.worker.slice(-64));
export type WorkerContract = z.infer<typeof contractSchema>;
const hex = z.string().regex(/^[a-f0-9]{64}$/);
export const transport = z
	.strictObject({
		apiIp: ip,
		callbackIp: ip,
		podIp: ip,
		peer: z
			.string()
			.refine((v) => isIPv4(v) && /^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(v)),
	})
	.refine((v) => new Set([v.apiIp, v.callbackIp, v.podIp]).size === 3);

export function inputJson(input: string): unknown {
	if (Buffer.byteLength(input) > 65536) throw new Error("Input too large");
	const value: unknown = JSON.parse(input);
	if (parseDocument(input, { schema: "json", uniqueKeys: true, logLevel: "error" }).errors.length)
		throw new Error("Ambiguous input");
	return value;
}

// Public inputs shared by the issuer and services. Change session on every reconnect.
export const linkSchema = z
	.strictObject({
		contract: contractSchema,
		apiIp: ip,
		apiPort: z.literal(16443),
		apiCa: certificate,
		peer: transport.shape.peer,
		podIp: ip,
		backend: z.uuid(),
		hostPin: hex,
		policy: hex,
		session: z.uuid(),
		node: z.int().min(1).max(9999),
		access: z.enum(["read", "fixture"]),
		expiresAt: z.int().positive(),
		cloud: z.boolean(),
	})
	.refine(
		(v) =>
			transport.safeParse({
				apiIp: v.apiIp,
				callbackIp: v.contract.callbackIp,
				podIp: v.podIp,
				peer: v.peer,
			}).success && v.apiCa.trim() !== v.contract.callbackCa.trim(),
	);
export type RelayLink = z.infer<typeof linkSchema>;
export function scope(link: RelayLink) {
	return createHash("sha256")
		.update(JSON.stringify(linkSchema.parse(link)))
		.digest("hex");
}
export const channelKey = hex;
const relaySchema = z
	.strictObject({
		mode: z.literal("relay"),
		link: linkSchema,
		signingKey: hex,
		apiKey: hex,
		callbackKey: hex,
		admit: z.boolean().default(false),
	})
	.refine((v) => new Set([v.signingKey, v.apiKey, v.callbackKey]).size === 3);
export function relayConfig(input: unknown, path: string) {
	const v = relaySchema.parse(input);
	return { ...v, ...v.link, profilePath: path };
}
export type RelayConfig = ReturnType<typeof relayConfig>;
export type ControllerConfig = RemoteConfig | RelayConfig;

const configSchema = z
	.object({
		contract: contractSchema,
		apiIp: ip,
		apiPort: z.number().int().min(1).max(65535),
		apiCa: certificate,
		apiToken: z
			.string()
			.min(16)
			.regex(/^[a-zA-Z0-9._~-]+$/),
		signingKey: z.string().regex(/^[a-f0-9]{64}$/),
		cert: z.string().min(1),
		key: z.string().min(1),
		admit: z.boolean().optional(),
	})
	.strict()
	.refine(
		(v) => v.apiIp !== v.contract.callbackIp && v.apiCa.trim() !== v.contract.callbackCa.trim(),
	);
export type RemoteConfig = z.infer<typeof configSchema>;
export function loadProfile(path: string | undefined, allowed: boolean) {
	if (path === undefined) return;
	try {
		if (!allowed) throw new Error();
		const raw = readFileSync(path, "utf8");
		const parsed = JSON.parse(raw);
		if (parsed?.mode === "relay") return relayConfig(inputJson(raw), path);
		const value = configSchema.parse(parsed);
		if (!new X509Certificate(value.cert).checkIP(value.contract.callbackIp)) throw new Error();
		return value;
	} catch {
		throw new Error("Invalid remote worker profile or incompatible runtime/authentication");
	}
}
// Token rotation and admission close must not orphan the existing worker.
export function binding(config: ControllerConfig) {
	return createHash("sha256")
		.update(
			JSON.stringify([
				config.contract,
				config.apiIp,
				config.apiPort,
				config.apiCa,
				...("mode" in config ? ["relay"] : []),
			]),
		)
		.digest("hex");
}
