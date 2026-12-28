import { callbackPort, namespace } from "../../../src/runtime/remote/pod.ts";
import { inputJson, relayWorkerContract } from "../../../src/runtime/remote/profile.ts";
import { relayLabels, relayNamespace } from "./persistent.ts";
import { printOffline } from "./relay-input.ts";
import { gate, locked } from "./render.ts";

function peer(ns: string, matchLabels: Record<string, string>) {
	return {
		namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": ns } },
		podSelector: { matchLabels },
	};
}

// Review sections for the existing persistent installation. Never an apply list.
// The hold quota already exists. A second quota cannot raise its limits.
export function workerPolicy(input: string) {
	const c = relayWorkerContract.parse(inputJson(input));
	const run = { "warren.io/run-id": c.runId };
	const baseline = locked(c, peer(relayNamespace, relayLabels));
	const ingress = {
		apiVersion: "networking.k8s.io/v1",
		kind: "NetworkPolicy",
		metadata: { namespace: relayNamespace, name: "worker-return" },
		spec: {
			podSelector: { matchLabels: relayLabels },
			policyTypes: ["Ingress"],
			ingress: [{ from: [peer(namespace, run)], ports: [{ protocol: "TCP", port: callbackPort }] }],
		},
	};
	const prepare = baseline
		.filter(
			(o) => !["Namespace", "Role", "ResourceQuota", "PersistentVolumeClaim"].includes(o.kind),
		)
		.map((o) => {
			if (o.kind === "NetworkPolicy" && "spec" in o) {
				const spec = o.spec;
				if (!spec || !("egress" in spec) || !spec.egress)
					throw new Error("Missing worker network rule");
				const egress = [...spec.egress];
				if (c.interactive || c.review)
					egress.push({
						// Match the dedicated namespace from egress/prepare.py and its run in one peer.
						to: [peer(`warren-egress-${c.runId.slice(4)}`, run)],
						ports: [{ protocol: "TCP", port: 3128 }],
					});
				return { ...o, spec: { ...o.spec, egress, podSelector: { matchLabels: run } } };
			}
			return o;
		});
	const [close, hold] = gate(c, false, "hold");
	const [quota, open] = gate(c, true, "hold");
	return {
		prepare: [close, ...prepare, ingress],
		storage: [hold, ...baseline.filter((o) => o.kind === "PersistentVolumeClaim")],
		authorizeOnce: [quota, open],
		relock: [close, hold],
	};
}
if (import.meta.main) await printOffline(workerPolicy);
