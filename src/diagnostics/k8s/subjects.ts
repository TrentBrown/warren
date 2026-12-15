import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
	AGENT_CONTAINER_NAME,
	INIT_CONTAINER_NAME,
	LABEL_MANAGED_BY,
	LABEL_NETWORK,
	LABEL_RUN_ID,
	MANAGED_BY_VALUE,
	podNameForRun,
} from "../../runtime/k8s/pod-spec.ts";
import type { DiagnosticCheck } from "../checks.ts";

export const PEER = "warren-doctor-peer";
export const CONTROL = "warren-doctor-control";
export const WITNESS = "witness";
const nonempty = z.string().trim().min(1);
const labels = z.record(z.string(), z.string());
const metadata = z.object({
	name: nonempty,
	namespace: nonempty,
	labels,
	uid: nonempty,
	deletionTimestamp: z.never().optional(),
});
const container = z.object({
	name: nonempty,
	image: nonempty,
	imagePullPolicy: z.string().optional(),
});
const status = z.object({
	name: nonempty,
	containerID: nonempty,
	restartCount: z.number().int().nonnegative(),
	imageID: z.string().optional(),
	state: z
		.object({
			running: z.object({ startedAt: nonempty }).optional(),
			terminated: z.object({ exitCode: z.number().int() }).optional(),
		})
		.strict(),
});

// Drop the raw API response (including environment values) at the observation boundary.
const pod = z.object({
	kind: z.literal("Pod"),
	metadata,
	spec: z.object({
		nodeName: nonempty,
		hostNetwork: z.literal(false).optional(),
		hostPID: z.literal(false).optional(),
		shareProcessNamespace: z.literal(false).optional(),
		runtimeClassName: nonempty.optional(),
		automountServiceAccountToken: z.boolean().optional(),
		volumes: z.array(z.record(z.string(), z.unknown())).default([]),
		containers: z.array(container).length(1),
		initContainers: z.array(container).default([]),
	}),
	status: z.object({
		phase: z.literal("Running"),
		podIP: z.ipv4(),
		containerStatuses: z.array(status).length(1),
		initContainerStatuses: z.array(status).default([]),
	}),
});
type Pod = z.infer<typeof pod>;
export interface Subjects {
	live: Pod;
	peer: Pod;
	control: Pod;
	serviceIP: string;
}

export function check(name: string, ok: boolean, hint: string): DiagnosticCheck {
	return ok ? { name, ok, message: "pass" } : { name, ok, message: "unverified", hint };
}

const policy = z.object({
	kind: z.literal("NetworkPolicy"),
	metadata: z.object({
		namespace: nonempty,
		name: nonempty,
		deletionTimestamp: z.never().optional(),
	}),
	spec: z.object({
		podSelector: z.object({ matchLabels: labels, matchExpressions: z.array(z.never()).optional() }),
		policyTypes: z.array(nonempty),
	}),
});

export function validatePolicies(input: unknown, namespace: string): void {
	const { items } = z.object({ items: z.array(policy).length(2) }).parse(input);
	function requireSelector(name: string, type: string, expected: Record<string, string>) {
		const match = items.find(
			(item) => item.metadata.namespace === namespace && item.metadata.name === name,
		);
		if (
			!match?.spec.policyTypes.includes(type) ||
			!isDeepStrictEqual(match.spec.podSelector.matchLabels, expected)
		) {
			throw new Error("unexpected policy selector");
		}
	}
	requireSelector("warren-runs-default-deny-ingress", "Ingress", {
		[LABEL_MANAGED_BY]: MANAGED_BY_VALUE,
	});
	requireSelector("warren-runs-restricted-egress", "Egress", { [LABEL_NETWORK]: "restricted" });
}

function namedPod(raw: unknown, namespace: string, name: string, containerName: string): Pod {
	const p = pod.parse(raw);
	const main = p.status.containerStatuses[0];
	if (
		p.metadata.name !== name ||
		p.metadata.namespace !== namespace ||
		p.spec.containers[0]?.name !== containerName ||
		main?.name !== containerName ||
		!main.state.running
	) {
		throw new Error("expected running container");
	}
	return p;
}

export function subjects(values: unknown[], namespace: string, runId: string): Subjects {
	const live = namedPod(values[0], namespace, podNameForRun(runId), AGENT_CONTAINER_NAME);
	const peer = namedPod(values[1], namespace, PEER, WITNESS);
	const control = namedPod(values[2], namespace, CONTROL, WITNESS);
	const serviceIP = z
		.object({
			kind: z.literal("Service"),
			metadata: z.object({ name: z.literal("kubernetes"), namespace: z.literal("default") }),
			spec: z.object({
				clusterIP: z.ipv4(),
				ports: z
					.array(z.object({ port: z.number(), protocol: z.literal("TCP").optional() }))
					.refine((ports) => ports.some((p) => p.port === 443)),
			}),
		})
		.parse(values[3]).spec.clusterIP;
	const pods = [live, peer, control];
	if (
		new Set(pods.map((p) => p.metadata.uid)).size !== 3 ||
		new Set([...pods.map((p) => p.status.podIP), serviceIP, "169.254.169.254"]).size !== 5 ||
		control.spec.nodeName !== live.spec.nodeName
	)
		throw new Error("witness placement");
	const run = live.metadata.labels;
	if (
		run[LABEL_RUN_ID] !== runId ||
		run[LABEL_NETWORK] !== "restricted" ||
		run[LABEL_MANAGED_BY] !== MANAGED_BY_VALUE ||
		peer.metadata.labels[LABEL_MANAGED_BY] !== MANAGED_BY_VALUE ||
		control.metadata.labels[LABEL_MANAGED_BY] === MANAGED_BY_VALUE ||
		control.metadata.labels[LABEL_NETWORK] !== undefined
	) {
		throw new Error("policy membership");
	}
	if (peer.spec.initContainers.length || control.spec.initContainers.length)
		throw new Error("unexpected fixture");
	return { live, peer, control, serviceIP };
}

function hasPullEvidence(
	spec: z.infer<typeof container> | undefined,
	runtime: z.infer<typeof status> | undefined,
) {
	return spec?.imagePullPolicy === "Always" && Boolean(runtime?.imageID?.trim());
}

// The shipped profile mounts only workspace, seed and optional PVC data.
// Unknown volume types (including Secret and token projection) cannot prove absence.
function safeVolumes(live: Pod) {
	return (
		live.spec.automountServiceAccountToken === false &&
		live.spec.volumes.every((volume) =>
			Object.keys(volume).every((key) =>
				["name", "emptyDir", "configMap", "persistentVolumeClaim"].includes(key),
			),
		)
	);
}

export function runtimeChecks(live: Pod, tokenAbsent: boolean): DiagnosticCheck[] {
	const { spec, status } = live;
	const init = spec.initContainers[0],
		result = status.initContainerStatuses[0];
	const initOK =
		spec.initContainers.length === 1 &&
		status.initContainerStatuses.length === 1 &&
		init?.name === INIT_CONTAINER_NAME &&
		result?.name === INIT_CONTAINER_NAME &&
		result.state.terminated?.exitCode === 0;
	return [
		check(
			"service_account",
			safeVolumes(live) && tokenAbsent,
			"Disable token automount and remove credential volumes. Check the token path inside the agent.",
		),
		check(
			"init_image",
			initOK && hasPullEvidence(init, result),
			"Check workspace-init exit, image ID and Always pull policy.",
		),
		check(
			"agent_image",
			hasPullEvidence(spec.containers[0], status.containerStatuses[0]),
			"Check agent image ID and Always pull policy.",
		),
	];
}
