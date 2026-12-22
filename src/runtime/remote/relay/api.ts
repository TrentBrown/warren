import { z } from "zod";
import { podNameForRun } from "../../k8s/pod-name.ts";
import type { WorkerApi } from "../client.ts";
import { namespace } from "../pod.ts";
import type { RelayLink, ServiceLink } from "../profile.ts";

// Only presence crosses the boundary. A named absence never authorizes cleanup.
export function operations(link: RelayLink, api: Pick<WorkerApi, "read">) {
	const read = z.strictObject({ op: z.literal("read") });
	function check() {
		if (link.access !== "read" || Date.now() >= link.expiresAt) throw new Error("Read unavailable");
	}
	return async (input: unknown) => {
		read.parse(input);
		check();
		const pod = await api.read();
		check();
		return presence(link, pod);
	};
}
export function presence(link: ServiceLink, pod: Awaited<ReturnType<WorkerApi["read"]>>) {
	if (pod === null) return { present: false };
	if (
		pod.apiVersion !== "v1" ||
		pod.kind !== "Pod" ||
		pod.metadata?.name !== podNameForRun(link.contract.runId) ||
		pod.metadata.namespace !== namespace ||
		typeof pod.metadata.uid !== "string" ||
		!pod.metadata.uid.trim()
	)
		throw new Error("Unexpected pod identity");
	return { present: true };
}
