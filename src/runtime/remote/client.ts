import type { V1Pod } from "@kubernetes/client-node";
import { podNameForRun } from "../k8s/pod-name.ts";
import { secureRequest } from "./https.ts";
import { namespace } from "./pod.ts";
import type { RemoteConfig } from "./profile.ts";

export interface WorkerApi {
	create(pod: V1Pod): Promise<V1Pod>;
	read(): Promise<V1Pod | null>;
	remove(uid: string): Promise<void>;
	logs(): Promise<string>;
	metrics(): Promise<unknown>;
}
export function workerApi(config: RemoteConfig): WorkerApi {
	const name = podNameForRun(config.contract.runId);
	const path = `/namespaces/${namespace}/pods`;
	const pods = `/api/v1${path}`;
	const pod = `${pods}/${name}`;
	const origin = `https://${config.apiIp}:${config.apiPort}`;
	async function call(resource: string, method = "GET", body?: unknown) {
		const r = await secureRequest(origin + resource, config.apiCa, config.apiToken, method, body);
		if (r.status === 404 && resource === pod && method === "GET") {
			const status = JSON.parse(r.text);
			if (
				status.kind === "Status" &&
				status.reason === "NotFound" &&
				status.details?.name === name &&
				status.details?.kind === "pods"
			)
				return null;
		}
		if (r.status < 200 || r.status >= 300) throw new Error("worker API request failed");
		return r.text;
	}
	return {
		async create(body) {
			return JSON.parse((await call(pods, "POST", body)) ?? "null");
		},
		async read() {
			const text = await call(pod);
			if (text === null) return null;
			const value = JSON.parse(text);
			if (value?.kind !== "Pod") throw new Error("invalid pod response");
			return value;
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
