import type { V1Pod } from "@kubernetes/client-node";
import { z } from "zod";
import { podNameForRun } from "../k8s/pod-name.ts";
import { secureRequest } from "./https.ts";
import { namespace } from "./pod.ts";
import type { RemoteConfig } from "./profile.ts";

// Trust only a matching Kubernetes failure on the pinned API connection.
// A generic 403 from an intermediary or a conflicting name proves nothing.
const cause = z.strictObject({
	field: z.string().optional(),
	message: z.string().optional(),
	reason: z.string().optional(),
});
const failure = z.strictObject({
	apiVersion: z.literal("v1"),
	kind: z.literal("Status"),
	status: z.literal("Failure"),
	code: z.int32(),
	reason: z.string(),
	message: z.string().optional(),
	// A failure Status identifies the resource in details. Only absent or
	// empty list metadata is expected here, never a second object identity.
	metadata: z.strictObject({}).optional(),
	details: z.strictObject({
		causes: z.array(cause).optional(),
		retryAfterSeconds: z.int32().nonnegative().optional(),
		group: z.literal("").optional(),
		kind: z.enum(["pods", "Pod"]),
		name: z.string().optional(),
		namespace: z.literal(namespace).optional(),
	}),
});

export class PodCreateRefused extends Error {
	constructor(readonly reason: "Forbidden" | "Invalid") {
		super("Pod creation refused");
	}
}

// In valid JSON each colon outside a string introduces exactly one member.
// Duplicate keys (including escaped spellings) make JSON.parse discard at
// least one member. Never trust a response that lost information this way.
function podResponse(text: string, responseKind: "Pod" | "Status") {
	let members = 0;
	const value = JSON.parse(text, (_key: string, item: unknown, context?: { source?: string }) => {
		// Every number in a supported Status is an integer. Check the original
		// token before trusting any converted value, even an apparent zero.
		if (
			responseKind === "Status" &&
			typeof item === "number" &&
			(!Number.isSafeInteger(item) || context?.source !== String(item))
		)
			throw new Error("invalid status integer");
		if (item && typeof item === "object" && !Array.isArray(item))
			members += Object.keys(item).length;
		return item;
	});
	let quoted = false;
	for (let i = 0; i < text.length; i++) {
		if (quoted && text[i] === "\\") i++;
		else if (text[i] === '"') quoted = !quoted;
		else if (!quoted && text[i] === ":") members--;
	}
	if (members !== 0) throw new Error("ambiguous pod response");
	return value;
}

function podFailure(status: number, text: string, name: string) {
	let value: unknown;
	try {
		value = podResponse(text, "Status");
	} catch {
		return;
	}
	const result = failure.safeParse(value);
	if (!result.success || result.data.code !== status) return;
	const { details, reason } = result.data;
	if (status === 404 && details.kind !== "pods") return;
	// Authorization may reject the collection POST before reading the pod name.
	if (details.name === name || (status === 403 && details.name === undefined)) return reason;
	return undefined;
}

function checkRefusal(status: number, text: string, name: string) {
	if (status !== 403 && status !== 422) return;
	const reason = podFailure(status, text, name);
	if ((status === 403 && reason === "Forbidden") || (status === 422 && reason === "Invalid"))
		throw new PodCreateRefused(reason);
}

export interface WorkerApi {
	create(pod: V1Pod): Promise<V1Pod>;
	read(): Promise<V1Pod | null>;
	remove(uid: string): Promise<void>;
	logs(): Promise<string>;
	metrics(): Promise<unknown>;
}
export function workerApi(
	config: Pick<RemoteConfig, "contract" | "apiIp" | "apiPort" | "apiCa" | "apiToken">,
): WorkerApi {
	const name = podNameForRun(config.contract.runId);
	const path = `/namespaces/${namespace}/pods`;
	const pods = `/api/v1${path}`;
	const pod = `${pods}/${name}`;
	const origin = `https://${config.apiIp}:${config.apiPort}`;
	async function call(resource: string, method = "GET", body?: unknown) {
		const r = await secureRequest(origin + resource, config.apiCa, config.apiToken, method, body);
		// Log tails can start mid-character. Only pod API responses establish ownership.
		if (!r.validUtf8 && [pods, pod].includes(resource))
			throw new Error("invalid pod response encoding");
		if (r.status === 404 && resource === pod && method === "GET") {
			if (podFailure(r.status, r.text, name) === "NotFound") return null;
		}
		if (method === "POST" && resource === pods) checkRefusal(r.status, r.text, name);
		if (r.status < 200 || r.status >= 300) throw new Error("worker API request failed");
		return r.text;
	}
	function requirePod(text: string | null): V1Pod {
		const value = text === null ? null : podResponse(text, "Pod");
		if (
			value?.apiVersion !== "v1" ||
			value.kind !== "Pod" ||
			value.metadata?.name !== name ||
			value.metadata?.namespace !== namespace
		)
			throw new Error("invalid pod response");
		return value;
	}
	return {
		async create(body) {
			return requirePod(await call(pods, "POST", body));
		},
		async read() {
			const text = await call(pod);
			return text === null ? null : requirePod(text);
		},
		async remove(uid) {
			await call(pod, "DELETE", {
				apiVersion: "v1",
				kind: "DeleteOptions",
				preconditions: { uid },
			});
		},
		async logs() {
			return (await call(`${pod}/log?container=agent&limitBytes=65536`)) ?? "";
		},
		async metrics() {
			return JSON.parse((await call(`/apis/metrics.k8s.io/v1beta1${path}/${name}`)) ?? "null");
		},
	};
}
