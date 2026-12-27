import { createHash, X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { isIPv4 } from "node:net";
import { parseDocument } from "yaml";
import { z } from "zod";
import {
	certificate,
	contractSchema,
	interactiveStage,
	ip,
	relayWorkerContract,
} from "./worker-contract.ts";

export {
	contractSchema,
	imageParent,
	imageReference,
	interactiveStage,
	relayWorkerContract,
	type WorkerContract,
} from "./worker-contract.ts";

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
function linkFor<T extends "read" | "worker">(access: T) {
	return z
		.strictObject({
			contract: access === "worker" ? relayWorkerContract : contractSchema,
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
			access: z.literal(access),
			expiresAt: z
				.int()
				.positive()
				.max(8640000000000000 - 1),
			cloud: z.boolean(),
		})
		.refine(
			(v) =>
				![v.apiIp, v.podIp, v.peer].includes(interactiveStage(v.contract)?.proxyIp ?? "") &&
				transport.safeParse({
					apiIp: v.apiIp,
					callbackIp: v.contract.callbackIp,
					podIp: v.podIp,
					peer: v.peer,
				}).success &&
				v.apiCa.trim() !== v.contract.callbackCa.trim(),
		);
}
export const linkSchema = linkFor("read");
const workerLink = linkFor("worker");
export const serviceLink = z.union([linkSchema, workerLink]);
export type ServiceLink = z.infer<typeof serviceLink>;
export type RelayLink = z.infer<typeof linkSchema>;
export function scope(link: ServiceLink) {
	return createHash("sha256")
		.update(JSON.stringify(serviceLink.parse(link)))
		.digest("hex");
}
export const channelKey = hex;
const relaySchema = z
	.strictObject({
		mode: z.literal("relay"),
		link: linkSchema,
		diagnosticKey: hex,
		apiKey: hex,
		callbackKey: hex,
	})
	.refine((v) => new Set([v.diagnosticKey, v.apiKey, v.callbackKey]).size === 3);
export function relayConfig(input: unknown, path: string) {
	const v = relaySchema.parse(input);
	return { ...v, ...v.link, profilePath: path };
}
export type RelayConfig = ReturnType<typeof relayConfig>;
const workerSchema = z
	.strictObject({
		mode: z.literal("relay-worker"),
		link: workerLink,
		apiKey: hex,
		callbackKey: hex,
		signingKey: hex,
	})
	.refine((v) => new Set([v.apiKey, v.callbackKey, v.signingKey]).size === 3);
export function workerConfig(input: unknown, path: string) {
	const v = workerSchema.parse(input);
	return { ...v, ...v.link, profilePath: path };
}
export type WorkerConfig = ReturnType<typeof workerConfig>;
export type ActiveConfig = RemoteConfig | WorkerConfig;
export type ControllerConfig = ActiveConfig | RelayConfig;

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
		const parsed = inputJson(raw);
		if (parsed && typeof parsed === "object" && "mode" in parsed)
			return parsed.mode === "relay-worker"
				? workerConfig(parsed, path)
				: relayConfig(parsed, path);
		const value = configSchema.parse(parsed);
		if (!new X509Certificate(value.cert).checkIP(value.contract.callbackIp)) throw new Error();
		return value;
	} catch {
		throw new Error("Invalid remote worker profile or incompatible runtime/authentication");
	}
}
// Token rotation and admission close must not orphan the existing worker.
export function binding(config: ActiveConfig) {
	return createHash("sha256")
		.update(
			JSON.stringify([
				config.contract,
				config.apiIp,
				config.apiPort,
				config.apiCa,
				...("mode" in config ? [config.mode, config.signingKey] : []),
			]),
		)
		.digest("hex");
}
