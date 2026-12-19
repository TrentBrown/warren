import { createHash, X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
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
		const value = configSchema.parse(JSON.parse(readFileSync(path, "utf8")));
		if (!new X509Certificate(value.cert).checkIP(value.contract.callbackIp)) throw new Error();
		return value;
	} catch {
		throw new Error("Invalid remote worker profile or incompatible runtime/authentication");
	}
}
// Token rotation and admission close must not orphan the existing worker.
export function binding(config: RemoteConfig) {
	return createHash("sha256")
		.update(JSON.stringify([config.contract, config.apiIp, config.apiPort, config.apiCa]))
		.digest("hex");
}
