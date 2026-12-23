import { z } from "zod";
import { podNameForRun } from "../../../src/runtime/k8s/pod-name.ts";
import { callbackPort, namespace as workers } from "../../../src/runtime/remote/pod.ts";
import { inputJson } from "../../../src/runtime/remote/profile.ts";
import { parseRelay, printOffline } from "./relay-input.ts";
import { relayClaim, transport } from "./relay-pod.ts";

const relay = "warren-relay";

export { labels as relayLabels, relay as relayNamespace };

const diagnostics = "warren-diagnostics";
const verifier = "warren-verifier";
const network = "networking.k8s.io/v1";
const rbac = "rbac.authorization.k8s.io/v1";
const storageClassName = "upcloud-block-storage-maxiops-encrypted";
const labels = {
	"app.kubernetes.io/name": "warren-transport",
	"app.kubernetes.io/instance": relay,
};
const ports = [{ protocol: "TCP", port: callbackPort }];
const metadata = { namespace: relay, name: relay };

function account(namespace: string, name: string) {
	return {
		apiVersion: "v1",
		kind: "ServiceAccount",
		metadata: { namespace, name },
		automountServiceAccountToken: false,
	};
}

function hold(namespace: string) {
	const hard = {
		pods: "0",
		"count/pods": "0",
		services: "0",
		secrets: "0",
		persistentvolumeclaims: "0",
	};
	return [
		{
			apiVersion: "v1",
			kind: "Namespace",
			metadata: { name: namespace, labels: { "pod-security.kubernetes.io/enforce": "restricted" } },
		},
		{
			apiVersion: "v1",
			kind: "ResourceQuota",
			metadata: { namespace, name: "hold" },
			spec: { hard },
		},
		{
			apiVersion: network,
			kind: "NetworkPolicy",
			metadata: { namespace, name: "isolate" },
			spec: { podSelector: {}, policyTypes: ["Ingress", "Egress"], ingress: [], egress: [] },
		},
	];
}

function peer(namespace: string, matchLabels: Record<string, string>) {
	return {
		namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": namespace } },
		podSelector: { matchLabels },
	};
}

function diagnosticScope(runId: string) {
	const source = { "app.kubernetes.io/name": verifier, "warren.io/run-id": runId };
	const role = { namespace: workers, name: "warren-read-one" };
	const reader = account(workers, "warren-api-reader");
	return [
		{
			apiVersion: network,
			kind: "NetworkPolicy",
			metadata,
			spec: {
				podSelector: { matchLabels: labels },
				policyTypes: ["Ingress"],
				ingress: [{ from: [peer(diagnostics, source)], ports }],
			},
		},
		{
			apiVersion: network,
			kind: "NetworkPolicy",
			metadata: { namespace: diagnostics, name: "callback-only" },
			spec: {
				podSelector: { matchLabels: source },
				policyTypes: ["Egress"],
				egress: [{ to: [peer(relay, labels)], ports }],
			},
		},
		reader,
		{
			apiVersion: rbac,
			kind: "Role",
			metadata: role,
			rules: [
				{
					apiGroups: [""],
					resources: ["pods"],
					resourceNames: [podNameForRun(runId)],
					verbs: ["get"],
				},
			],
		},
		{
			apiVersion: rbac,
			kind: "RoleBinding",
			metadata: role,
			roleRef: { apiGroup: "rbac.authorization.k8s.io", kind: "Role", name: role.name },
			subjects: [{ kind: "ServiceAccount", ...reader.metadata }],
		},
	];
}

const request = z.strictObject({
	phase: z.enum(["enroll", "steady"]),
	storage: z.strictObject({
		name: z.literal(storageClassName),
		provisioner: z.literal("storage.csi.upcloud.com"),
		encryption: z.literal("data-at-rest"),
		reclaimPolicy: z.literal("Retain"),
	}),
	relay: z.unknown(),
});

// Review sections, deliberately not an apply list. The storage request can incur charges.
export function installation(input: string) {
	const { phase, relay: raw } = request.parse(inputJson(input));
	const config = parseRelay(JSON.stringify(raw));
	const { callbackIp, runId } = config.contract;
	return {
		foundation: [
			...hold(relay),
			account(relay, relay),
			...hold(diagnostics),
			account(diagnostics, verifier),
			...hold(workers),
		],
		storageRequest: {
			apiVersion: "v1",
			kind: "PersistentVolumeClaim",
			metadata: { namespace: relay, name: relayClaim },
			spec: {
				storageClassName,
				volumeMode: "Filesystem",
				accessModes: ["ReadWriteOncePod"],
				resources: { requests: { storage: "1Gi" } },
			},
		},
		stopped: [
			{
				apiVersion: "v1",
				kind: "Service",
				metadata,
				spec: { type: "ClusterIP", clusterIP: callbackIp, selector: labels, ports },
			},
			...transport(config, metadata, labels, phase),
		],
		diagnostic: diagnosticScope(runId),
	};
}

if (import.meta.main) await printOffline(installation);
