import { control, runs } from "./settings.ts";

export const origin = "/fixtures/warren.git";

// Prebind the independently seeded volume. An empty replacement would
// lose both duplicate protection and the ability to verify past receipts.
export function fixtureClaim() {
	return {
		apiVersion: "v1",
		kind: "PersistentVolumeClaim",
		metadata: { namespace: runs, name: "fixture" },
		spec: {
			accessModes: ["ReadWriteOnce"],
			storageClassName: "warren-encrypted-retain",
			volumeName: "warren-dev-runs-fixture",
			resources: { requests: { storage: "10Gi" } },
		},
	};
}

// The standard builder sorts init env by name, including the optional Git
// entry. Refuse drift rather than replacing an unrelated variable by index.
const path = "/spec/initContainers/0/env/3";
const expression = `[
 JSONPatch{op:"test",path:"${path}/name",value:"WARREN_REPO_URL"},
 JSONPatch{op:"test",path:"${path}/value",value:"fake://synthetic/fixture"},
 JSONPatch{op:"replace",path:"${path}/value",value:"${origin}"},
 JSONPatch{op:"add",path:"/spec/volumes/-",value:Object.spec.volumes{name:"fixture",persistentVolumeClaim:Object.spec.volumes.persistentVolumeClaim{claimName:"fixture"}}},
 JSONPatch{op:"add",path:"/spec/initContainers/0/volumeMounts/-",value:Object.spec.initContainers.volumeMounts{name:"fixture",mountPath:"/fixtures",readOnly:true}},
 JSONPatch{op:"add",path:"/spec/containers/0/volumeMounts/-",value:Object.spec.containers.volumeMounts{name:"fixture",mountPath:"/fixtures"}}
]`;

export function mutation() {
	const name = "warren-dev-origin";
	const apiVersion = "admissionregistration.k8s.io/v1";
	return [
		{
			apiVersion,
			kind: "MutatingAdmissionPolicy",
			metadata: { name },
			spec: {
				failurePolicy: "Fail",
				reinvocationPolicy: "Never",
				matchConstraints: {
					resourceRules: [
						{ apiGroups: [""], apiVersions: ["v1"], operations: ["CREATE"], resources: ["pods"] },
					],
				},
				matchConditions: [
					{
						name: "warren",
						expression: `request.userInfo.username == "system:serviceaccount:${control}:warren"`,
					},
				],
				mutations: [{ patchType: "JSONPatch", jsonPatch: { expression } }],
			},
		},
		{
			apiVersion,
			kind: "MutatingAdmissionPolicyBinding",
			metadata: { name },
			spec: {
				policyName: name,
				matchResources: {
					namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": runs } },
				},
			},
		},
	];
}
