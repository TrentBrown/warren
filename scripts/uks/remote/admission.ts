import type { V1Container } from "@kubernetes/client-node";
import { namespace, workerPod } from "../../../src/runtime/remote/pod.ts";
import type { WorkerContract } from "../../../src/runtime/remote/profile.ts";

const literal = JSON.stringify;
function container(c: string, expected: V1Container, id: string) {
	const env = expected.env ?? [];
	return [
		`${c}.name == ${literal(expected.name)} && ${c}.image == ${literal(expected.image)} && ${c}.imagePullPolicy == "Always"`,
		`${c}.command == ${literal(expected.command)} && !has(${c}.args) && !has(${c}.workingDir) && !has(${c}.lifecycle)`,
		`!has(${c}.livenessProbe) && !has(${c}.readinessProbe) && !has(${c}.startupProbe) && !has(${c}.restartPolicy) && !has(${c}.ports)`,
		`!has(${c}.envFrom) && size(${c}.env) == ${env.length} && ${c}.env.all(e, !has(e.valueFrom))`,
		...env.map((e, i) => {
			const v = `${c}.env[${i}]`;
			const check =
				e.name === "WARREN_API_TOKEN"
					? `${v}.value.matches("^wrs1[.]${id}[.][0-9a-f]{64}$")`
					: `${v}.value == ${literal(e.value)}`;
			return `${v}.name == ${literal(e.name)} && ${check}`;
		}),
		`${c}.securityContext.runAsUser == 1000 && ${c}.securityContext.runAsGroup == 1000 && ${c}.securityContext.runAsNonRoot && !${c}.securityContext.allowPrivilegeEscalation && !has(${c}.securityContext.capabilities.add) && ${c}.securityContext.capabilities.drop == ["ALL"]`,
		`size(${c}.volumeMounts) == 2 && ${c}.volumeMounts.all(m, !has(m.subPath) && !has(m.subPathExpr) && !has(m.mountPropagation)) && !has(${c}.volumeDevices)`,
		`${c}.volumeMounts.exists_one(m,m.name=="workspace" && m.mountPath=="/workspace" && (!has(m.readOnly)||!m.readOnly))`,
		`${c}.volumeMounts.exists_one(m,m.name=="fixture" && m.mountPath=="/fixtures" && ${expected.name === "agent" ? "(!has(m.readOnly)||!m.readOnly)" : "m.readOnly"})`,
		...(["requests", "limits"] as const).flatMap((key) =>
			Object.entries(expected.resources?.[key] ?? {}).map(
				([resource, value]) => `${c}.resources.${key}[${literal(resource)}] == ${literal(value)}`,
			),
		),
	];
}
export const controller = "external-controller";
export function admission(contract: WorkerContract) {
	const pod = workerPod(contract, "");
	const init = pod.spec?.initContainers?.[0],
		agent = pod.spec?.containers[0];
	if (!init || !agent) throw new Error("Invalid worker template");
	const pulls = "object.spec.imagePullSecrets";
	const reference = contract.pullSecret
		? `has(${pulls}) && size(${pulls}) == 1 && ${pulls}[0].name == ${literal(contract.pullSecret)}`
		: `!has(${pulls})`;
	const expressions = [
		`request.operation=="CREATE" && request.userInfo.username=="system:serviceaccount:${namespace}:${controller}"`,
		`object.metadata.name==${literal(pod.metadata?.name)} && object.metadata.labels["warren.io/run-id"]==${literal(contract.runId)}`,
		`object.spec.serviceAccountName=="default" && !object.spec.automountServiceAccountToken && !object.spec.enableServiceLinks && ${reference}`,
		'object.spec.restartPolicy=="Never" && object.spec.activeDeadlineSeconds==600 && !has(object.spec.runtimeClassName) && !has(object.spec.nodeName)',
		'object.spec.dnsPolicy=="None" && object.spec.dnsConfig.nameservers==["127.0.0.1"] && !has(object.spec.dnsConfig.searches) && !has(object.spec.hostAliases)',
		"size(object.spec.initContainers)==1 && size(object.spec.containers)==1 && !has(object.spec.ephemeralContainers)",
		'size(object.spec.volumes)==2 && object.spec.volumes.exists_one(v,v.name=="workspace" && has(v.emptyDir) && v.emptyDir.sizeLimit=="1Gi") && object.spec.volumes.exists_one(v,v.name=="fixture" && has(v.persistentVolumeClaim) && v.persistentVolumeClaim.claimName=="fixture" && (!has(v.persistentVolumeClaim.readOnly)||!v.persistentVolumeClaim.readOnly))',
		'object.spec.securityContext.fsGroup==1000 && object.spec.securityContext.seccompProfile.type=="RuntimeDefault"',
		...container("variables.init", init, contract.runId),
		...container("variables.agent", agent, contract.runId),
	];
	const apiVersion = "admissionregistration.k8s.io/v1",
		metadata = { name: namespace };
	return [
		{
			apiVersion,
			kind: "ValidatingAdmissionPolicy",
			metadata,
			spec: {
				failurePolicy: "Fail",
				matchConstraints: {
					resourceRules: [
						{
							apiGroups: [""],
							apiVersions: ["v1"],
							resources: ["pods", "pods/ephemeralcontainers"],
							operations: ["CREATE", "UPDATE"],
						},
					],
				},
				variables: [
					{ name: "init", expression: "object.spec.initContainers[0]" },
					{ name: "agent", expression: "object.spec.containers[0]" },
				],
				validations: expressions.map((expression) => ({ expression })),
			},
		},
		{
			apiVersion,
			kind: "ValidatingAdmissionPolicyBinding",
			metadata,
			spec: {
				policyName: namespace,
				validationActions: ["Deny"],
				matchResources: {
					namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": namespace } },
				},
			},
		},
	];
}
