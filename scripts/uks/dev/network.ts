import { control, runs } from "./settings.ts";

const pod = (app: string) => ({ matchLabels: { app } });
const namespaceSelector = (name: string) => ({
	matchLabels: { "kubernetes.io/metadata.name": name },
});
const peer = (namespace: string, app: string) => ({
	namespaceSelector: namespaceSelector(namespace),
	podSelector: pod(app),
});
const tcp = (port: number) => [{ protocol: "TCP", port }];

export function isolation(api: string) {
	const dns = {
		to: [
			{
				namespaceSelector: namespaceSelector("kube-system"),
				podSelector: { matchLabels: { "k8s-app": "kube-dns" } },
			},
		],
		ports: [...tcp(53), { protocol: "UDP", port: 53 }],
	};
	const policy = (namespace: string, name: string, rules: Record<string, unknown>) => ({
		apiVersion: "networking.k8s.io/v1",
		kind: "NetworkPolicy",
		metadata: { name, namespace },
		spec: { podSelector: {}, policyTypes: ["Ingress", "Egress"], ...rules },
	});
	const runner = { matchLabels: { "warren.io/managed-by": "warren" } };
	return [
		...[control, runs].map((name) => ({
			apiVersion: "v1",
			kind: "Namespace",
			metadata: { name, labels: { "pod-security.kubernetes.io/enforce": "restricted" } },
		})),
		policy(control, "deny", {}),
		policy(runs, "deny", {}),
		policy(control, "database", {
			podSelector: pod("postgres"),
			ingress: [{ from: [peer(control, "warren")], ports: tcp(5432) }],
		}),
		policy(control, "warren", {
			podSelector: pod("warren"),
			ingress: [
				{
					from: [{ namespaceSelector: namespaceSelector(runs), podSelector: runner }],
					ports: tcp(8080),
				},
			],
			egress: [
				dns,
				{ to: [peer(control, "postgres")], ports: tcp(5432) },
				{ to: [{ ipBlock: { cidr: `${api}/32` } }], ports: tcp(443) },
			],
		}),
		policy(runs, "callbacks", {
			podSelector: runner,
			egress: [dns, { to: [peer(control, "warren")], ports: tcp(8080) }],
		}),
		...["warren", "postgres"].map((name) => ({
			apiVersion: "v1",
			kind: "ServiceAccount",
			metadata: { name, namespace: control },
			automountServiceAccountToken: false,
		})),
		{
			apiVersion: "v1",
			kind: "ServiceAccount",
			metadata: { name: "default", namespace: runs },
			automountServiceAccountToken: false,
		},
		{
			apiVersion: "rbac.authorization.k8s.io/v1",
			kind: "RoleBinding",
			metadata: { name: "runs", namespace: runs },
			roleRef: { apiGroup: "rbac.authorization.k8s.io", kind: "Role", name: "runs" },
			subjects: [{ kind: "ServiceAccount", name: "warren", namespace: control }],
		},
	];
}
