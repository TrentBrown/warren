import { control, runs } from "./settings.ts";

export const origin = "/fixtures/warren.git";
export const sharedVolume = { name: "fixture", persistentVolumeClaim: { claimName: "fixture" } };
export const reader = { name: "fixture", mountPath: "/fixtures", readOnly: true };

// Both prebound PVs must present the same dedicated filesystem. Dynamic
// provisioning would produce two different origins and break run claims.
export function claims() {
	return [control, runs].map((namespace) => ({
		apiVersion: "v1",
		kind: "PersistentVolumeClaim",
		metadata: { namespace, name: "fixture" },
		spec: {
			accessModes: ["ReadWriteMany"],
			storageClassName: "warren-fixture-encrypted-retain",
			volumeName: `${namespace}-fixture`,
			resources: { requests: { storage: "1Gi" } },
		},
	}));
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
