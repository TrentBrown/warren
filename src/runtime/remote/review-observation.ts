import { isDeepStrictEqual } from "node:util";
import type { V1Container, V1Pod } from "@kubernetes/client-node";
import { StateTransitionError } from "../../core/errors.ts";

// The API may omit a false readOnly field. Require exactly the rendered mounts
// on the two fixture containers so neither can share the sign-in volume.
function fixtureMounts(container?: V1Container) {
	if (container?.volumeDevices !== undefined) return undefined;
	return container?.volumeMounts?.map(({ readOnly = false, ...mount }) => ({ ...mount, readOnly }));
}

export function verifyReview(pod: V1Pod, template: V1Pod) {
	const spec = pod.spec;
	const expected = template.spec;
	const init = spec?.initContainers;
	const {
		terminationMessagePath = "/dev/termination-log",
		terminationMessagePolicy = "File",
		...actual
	} = init?.[1] ?? {};
	if (
		!spec ||
		!expected ||
		init?.length !== 2 ||
		spec.containers.length !== 1 ||
		spec.ephemeralContainers !== undefined ||
		spec.hostPID ||
		spec.hostIPC ||
		spec.hostNetwork ||
		spec.shareProcessNamespace ||
		spec.runtimeClassName !== undefined ||
		spec.hostAliases !== undefined ||
		spec.automountServiceAccountToken !== false ||
		spec.enableServiceLinks !== false ||
		spec.serviceAccountName !== expected.serviceAccountName ||
		spec.activeDeadlineSeconds !== expected.activeDeadlineSeconds ||
		spec.restartPolicy !== expected.restartPolicy ||
		spec.dnsPolicy !== expected.dnsPolicy ||
		!isDeepStrictEqual(spec.dnsConfig, expected.dnsConfig) ||
		!isDeepStrictEqual(spec.securityContext, expected.securityContext) ||
		!isDeepStrictEqual(spec.imagePullSecrets, expected.imagePullSecrets) ||
		!isDeepStrictEqual(spec.volumes, expected.volumes) ||
		!isDeepStrictEqual(fixtureMounts(init[0]), fixtureMounts(expected.initContainers?.[0])) ||
		!isDeepStrictEqual(fixtureMounts(spec.containers[0]), fixtureMounts(expected.containers[0])) ||
		terminationMessagePath !== "/dev/termination-log" ||
		terminationMessagePolicy !== "File" ||
		!isDeepStrictEqual(actual, expected.initContainers?.[1])
	)
		throw new StateTransitionError("Review stage mismatch");
}
