import { isDeepStrictEqual } from "node:util";
import { check } from "./check.ts";

// A closed workload contract. A partial match could miss extra containers,
// injected credentials, host mounts or an exception to the deny policy.
const namespace = "pilot-a";
const labels = { app: "seats" };
const resources = { cpu: "1", memory: "4Gi", "ephemeral-storage": "10Gi" };
const pause = {
	name: "pause",
	image:
		"registry.k8s.io/pause@sha256:e5b941ef8f71de54dc3a13398226c269ba217d06650a21bd3afcf9d890cf1f41",
	resources: { requests: resources, limits: resources },
	securityContext: {
		allowPrivilegeEscalation: false,
		readOnlyRootFilesystem: true,
		capabilities: { drop: ["ALL"] },
	},
};
const pod = {
	automountServiceAccountToken: false,
	enableServiceLinks: false,
	securityContext: {
		runAsNonRoot: true,
		runAsUser: 65534,
		seccompProfile: { type: "RuntimeDefault" },
	},
	affinity: {
		podAntiAffinity: {
			requiredDuringSchedulingIgnoredDuringExecution: [
				{ labelSelector: { matchLabels: labels }, topologyKey: "kubernetes.io/hostname" },
			],
		},
	},
	containers: [pause],
};

export function inspectLoad(docs: unknown[]) {
	const expected = [
		{
			apiVersion: "v1",
			kind: "Namespace",
			metadata: { name: namespace, labels: { "pod-security.kubernetes.io/enforce": "restricted" } },
		},
		{
			apiVersion: "networking.k8s.io/v1",
			kind: "NetworkPolicy",
			metadata: { name: "isolate", namespace },
			spec: { podSelector: {}, policyTypes: ["Ingress", "Egress"] },
		},
		{
			apiVersion: "apps/v1",
			kind: "Deployment",
			metadata: { name: labels.app, namespace },
			spec: {
				replicas: 3,
				strategy: { type: "Recreate" },
				selector: { matchLabels: labels },
				template: { metadata: { labels }, spec: pod },
			},
		},
	];
	check(isDeepStrictEqual(docs, expected), "unexpected Pilot A workload");
}
