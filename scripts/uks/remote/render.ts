import type { V1NetworkPolicyPeer } from "@kubernetes/client-node";
import { podNameForRun } from "../../../src/runtime/k8s/pod-name.ts";
import { callbackPort, namespace } from "../../../src/runtime/remote/pod.ts";
import { contractSchema, type WorkerContract } from "../../../src/runtime/remote/profile.ts";
import { admission, controller } from "./admission.ts";

const rbac = "rbac.authorization.k8s.io/v1";
const metadata = { namespace, name: controller };
export function gate(c: WorkerContract, open: boolean, quotaName: string = controller) {
	const count = open ? "1" : "0";
	const quota = {
		apiVersion: "v1",
		kind: "ResourceQuota",
		metadata: { namespace, name: quotaName },
		spec: {
			hard: {
				pods: count,
				"count/pods": count,
				secrets: quotaName === "hold" && c.pullSecret ? "1" : "0",
				services: "0",
				persistentvolumeclaims: "1",
				"limits.cpu": "1",
				"limits.memory": "1Gi",
				"limits.ephemeral-storage": "2Gi",
			},
		},
	};
	const resourceNames = [podNameForRun(c.runId)];
	const role = {
		apiVersion: rbac,
		kind: "Role",
		metadata,
		rules: [
			{ apiGroups: [""], resources: ["pods"], resourceNames, verbs: ["get", "delete"] },
			{ apiGroups: [""], resources: ["pods/log"], resourceNames, verbs: ["get"] },
			{ apiGroups: ["metrics.k8s.io"], resources: ["pods"], resourceNames, verbs: ["get"] },
			...(open ? [{ apiGroups: [""], resources: ["pods"], verbs: ["create"] }] : []),
		],
	};
	return open ? [quota, role] : [role, quota];
}
export function locked(
	c: WorkerContract,
	peer: V1NetworkPolicyPeer = { ipBlock: { cidr: `${c.callbackIp}/32` } },
) {
	return [
		{
			apiVersion: "v1",
			kind: "Namespace",
			metadata: { name: namespace, labels: { "pod-security.kubernetes.io/enforce": "restricted" } },
		},
		...gate(c, false),
		{ apiVersion: "v1", kind: "ServiceAccount", metadata, automountServiceAccountToken: false },
		{
			apiVersion: rbac,
			kind: "RoleBinding",
			metadata,
			roleRef: { apiGroup: "rbac.authorization.k8s.io", kind: "Role", name: controller },
			subjects: [{ kind: "ServiceAccount", ...metadata }],
		},
		{
			apiVersion: "networking.k8s.io/v1",
			kind: "NetworkPolicy",
			metadata,
			spec: {
				podSelector: {},
				policyTypes: ["Ingress", "Egress"],
				ingress: [],
				egress: [
					{
						to: [peer],
						ports: [{ protocol: "TCP", port: callbackPort }],
					},
				],
			},
		},
		{
			apiVersion: "v1",
			kind: "PersistentVolumeClaim",
			metadata: { namespace, name: "fixture" },
			spec: {
				accessModes: ["ReadWriteOnce"],
				storageClassName: "warren-encrypted-retain",
				volumeName: "warren-external-fixture",
				resources: { requests: { storage: "10Gi" } },
			},
		},
		...admission(c),
	];
}
export function render(input: string, args: string[] = []) {
	const c = contractSchema.parse(JSON.parse(input));
	if (
		args.length > 1 ||
		(args.length === 1 && !["--lock", "--allow-one-verified-fixture"].includes(args[0] ?? ""))
	)
		throw new Error("Expected no arguments, --lock or --allow-one-verified-fixture");
	return {
		apiVersion: "v1",
		kind: "List",
		items: args.length ? gate(c, args[0] === "--allow-one-verified-fixture") : locked(c),
	};
}
if (import.meta.main) {
	try {
		console.log(JSON.stringify(render(await Bun.stdin.text(), process.argv.slice(2)), null, 2));
	} catch {
		console.error("Invalid external worker contract or arguments");
		process.exitCode = 1;
	}
}
