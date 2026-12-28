import { X509Certificate } from "node:crypto";
import { z } from "zod";
import { isId } from "../../core/ids.ts";
import { privateIp } from "./https.ts";

export const ip = z.string().refine(privateIp);
export function imageReference(role: string) {
	return z
		.string()
		.max(255)
		.regex(
			/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}\/(?:[a-z0-9]+(?:[-._][a-z0-9]+)*\/)*[a-z0-9-]+@sha256:[a-f0-9]{64}$/,
		)
		.refine((v) => v.includes(`/${role}@`));
}
export const certificate = z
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
// Only the persistent worker link and its policy accept a registry reference.
export function imageParent(ref: string) {
	return ref.slice(0, ref.lastIndexOf("/"));
}
export const relayWorkerContract = contractSchema
	.safeExtend({
		pullSecret: z.enum(["worker-pull-a", "worker-pull-b"]).optional(),
		review: z
			.strictObject({
				image: imageReference("warren-review"),
				proxyIp: ip,
				packetSha256: z.string().regex(/^[a-f0-9]{64}$/),
			})
			.optional(),
		interactive: z
			.strictObject({ image: imageReference("warren-interactive"), proxyIp: ip })
			.optional(),
	})
	.refine((c) => !(c.interactive && c.review))
	.refine(({ interactive, review, pullSecret, init, worker, callbackIp }) => {
		const i = interactive ?? review;
		return (
			!i ||
			(!!pullSecret &&
				imageParent(init) === imageParent(i.image) &&
				![worker, init].some((ref) => ref.slice(-64) === i.image.slice(-64)) &&
				callbackIp !== i.proxyIp)
		);
	})
	.refine((c) => !c.pullSecret || imageParent(c.init) === imageParent(c.worker));
export type WorkerContract = z.infer<typeof relayWorkerContract>;
export function sessionStage(contract: WorkerContract) {
	return contract.review ?? contract.interactive;
}
