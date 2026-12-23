import type { V1Pod } from "@kubernetes/client-node";
import { z } from "zod";
import { parseRelayJson } from "../../core/wire-runtime.ts";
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

function podFailure(status: number, text: string, name: string) {
	let value: unknown;
	try {
		value = parseRelayJson(text, (item, source) => {
			// Check the original integer token, even for an apparent zero.
			if (!Number.isSafeInteger(item) || source !== String(item))
				throw new Error("invalid status integer");
		});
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
type ApiIdentity = Pick<RemoteConfig, "contract" | "apiIp" | "apiPort" | "apiCa" | "apiToken">;

// A Pod and a Kubernetes Status are mutually exclusive envelopes.
// Reject mixed results even when the metadata matches the configured name.
const podEnvelope = z.strictObject({
	apiVersion: z.literal("v1"),
	kind: z.literal("Pod"),
	metadata: z.looseObject({ name: z.string(), namespace: z.literal(namespace) }),
	spec: z.looseObject({}).optional(),
	status: z.looseObject({}).optional(),
});

// Only a completed HTTPS response can establish this failure. Transport
// errors leave the isolated service without an authenticated API result.
export class WorkerApiResponseError extends Error {}

function requirePod(text: string, name: string): V1Pod {
	try {
		const value = parseRelayJson(text);
		const pod = podEnvelope.safeParse(value);
		if (pod.success && pod.data.metadata.name === name) return value as V1Pod;
	} catch {
		// Keep malformed response bodies out of diagnostics.
	}
	throw new WorkerApiResponseError("invalid pod response");
}

// The isolated service only imports this read capability. Never follow a
// redirect or interpret a generic proxy error as Kubernetes proof of absence.
export function namedPodReader(config: ApiIdentity): Pick<WorkerApi, "read"> {
	const name = podNameForRun(config.contract.runId);
	const url = `https://${config.apiIp}:${config.apiPort}/api/v1/namespaces/${namespace}/pods/${name}`;
	return {
		async read() {
			const result = await secureRequest(url, config.apiCa, config.apiToken, "GET");
			if (!result.validUtf8) throw new WorkerApiResponseError("invalid pod response encoding");
			if (result.status === 404 && podFailure(404, result.text, name) === "NotFound") return null;
			if (result.status !== 200) throw new WorkerApiResponseError("worker API request failed");
			return requirePod(result.text, name);
		},
	};
}

export function workerApi(config: ApiIdentity): WorkerApi {
	const name = podNameForRun(config.contract.runId);
	const path = `/namespaces/${namespace}/pods`;
	const pods = `/api/v1${path}`;
	const pod = `${pods}/${name}`;
	const origin = `https://${config.apiIp}:${config.apiPort}`;
	async function call(resource: string, method = "GET", body?: unknown) {
		const r = await secureRequest(origin + resource, config.apiCa, config.apiToken, method, body);
		// Log tails can start mid-character. Only pod API responses establish ownership.
		if (!r.validUtf8 && [pods, pod].includes(resource))
			throw new WorkerApiResponseError("invalid pod response encoding");
		if (method === "POST" && resource === pods) checkRefusal(r.status, r.text, name);
		if (r.status < 200 || r.status >= 300)
			throw new WorkerApiResponseError("worker API request failed");
		return r.text;
	}

	return {
		async create(body) {
			return requirePod(await call(pods, "POST", body), name);
		},
		...namedPodReader(config),
		async remove(uid) {
			await call(pod, "DELETE", {
				apiVersion: "v1",
				kind: "DeleteOptions",
				preconditions: { uid },
			});
		},
		async logs() {
			return call(`${pod}/log?container=agent&limitBytes=65536`);
		},
		async metrics() {
			const text = await call(`/apis/metrics.k8s.io/v1beta1${path}/${name}`);
			try {
				return JSON.parse(text);
			} catch {
				return null;
			}
		},
	};
}
