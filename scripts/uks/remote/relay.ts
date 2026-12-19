import { callbackPort, namespace } from "../../../src/runtime/remote/pod.ts";
import { parseRelay, printOffline } from "./relay-input.ts";
import { transport } from "./relay-pod.ts";
import { locked } from "./render.ts";

const relayNamespace = "warren-fixture-relay";
const apiVersion = "networking.k8s.io/v1";
const ports = [{ protocol: "TCP", port: callbackPort }];
function peer(ns: string, matchLabels: Record<string, string>) {
	return {
		namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": ns } },
		podSelector: { matchLabels },
	};
}

export function relayManifest(input: string) {
	const config = parseRelay(input);
	const { contract } = config;
	const worker = { "warren.io/run-id": contract.runId };
	const labels = { ...worker, "app.kubernetes.io/name": "warren-transport" };
	const metadata = { namespace: relayNamespace, name: "fixture-transport" };
	return {
		apiVersion: "v1",
		kind: "List",
		items: [
			...locked(contract, peer(relayNamespace, labels)),
			{
				apiVersion: "v1",
				kind: "Namespace",
				metadata: {
					name: relayNamespace,
					labels: { "pod-security.kubernetes.io/enforce": "restricted" },
				},
			},
			{
				apiVersion,
				kind: "NetworkPolicy",
				metadata: { ...metadata, name: "isolate" },
				spec: { podSelector: {}, policyTypes: ["Ingress", "Egress"], ingress: [], egress: [] },
			},
			{
				apiVersion,
				kind: "NetworkPolicy",
				metadata,
				spec: {
					podSelector: { matchLabels: labels },
					policyTypes: ["Ingress"],
					ingress: [{ from: [peer(namespace, worker)], ports }],
				},
			},
			{ apiVersion: "v1", kind: "ServiceAccount", metadata, automountServiceAccountToken: false },
			{
				apiVersion: "v1",
				kind: "Service",
				metadata,
				spec: { type: "ClusterIP", clusterIP: contract.callbackIp, selector: labels, ports },
			},
			...transport(config, metadata, labels),
		],
	};
}
if (import.meta.main) await printOffline(relayManifest);
