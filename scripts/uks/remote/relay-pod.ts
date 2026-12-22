import type { V1Container, V1PodSpec } from "@kubernetes/client-node";
import type { Relay } from "./relay-input.ts";

const securityContext = {
	allowPrivilegeEscalation: false,
	readOnlyRootFilesystem: true,
	capabilities: { drop: ["ALL"] },
};
const resources = {
	requests: { cpu: "50m", memory: "64Mi" },
	limits: { cpu: "500m", memory: "256Mi", "ephemeral-storage": "64Mi" },
};
const serve = { TCP: { "2222": { TCPForward: "127.0.0.1:2222" } } };
function forwarder(config: Relay): V1Container {
	return {
		name: "forwarder",
		image: config.sshImage,
		imagePullPolicy: "Always",
		securityContext,
		resources,
		env: [
			{ name: "API_SERVICE_IP", value: config.apiIp },
			{ name: "POD_IP", valueFrom: { fieldRef: { fieldPath: "status.podIP" } } },
		],
		volumeMounts: [
			{ name: "identity", mountPath: "/etc/relay/host", subPath: "host", readOnly: true },
			{
				name: "identity",
				mountPath: "/etc/relay/authorized_key",
				subPath: "authorized_key",
				readOnly: true,
			},
			{ name: "runtime", mountPath: "/run/relay" },
		],
	};
}

type State = "temporary" | "enroll" | "steady";
export const relayClaim = "warren-relay-state";
// fsGroup lets the daemon create a child but not chmod a root-owned volume.
// Tailscale repairs directory permissions on restart for the basename "tailscale".
const stateMount = "/var/lib/warren-relay";
const statePath = `${stateMount}/tailscale`;
const enrollment = {
	name: "TS_AUTHKEY",
	valueFrom: { secretKeyRef: { name: "relay-enrollment", key: "authkey" } },
};

function tailnet(config: Relay, state: State): V1Container {
	return {
		name: "tailnet",
		image: config.tailImage,
		imagePullPolicy: "Always",
		securityContext,
		resources,
		env: [
			{ name: "HOME", value: "/tmp" },
			{ name: "TS_USERSPACE", value: "true" },
			{ name: "TS_KUBE_SECRET", value: "" },
			{ name: "TS_STATE_DIR", value: state === "temporary" ? "/tmp/state" : statePath },
			...(state === "temporary" ? [] : [{ name: "TS_HOSTNAME", value: "warren-relay" }]),
			{ name: "TS_SOCKET", value: "/var/run/tailscale/tailscaled.sock" },
			{ name: "TS_ACCEPT_DNS", value: "false" },
			{ name: "TS_AUTH_ONCE", value: "true" },
			...(state === "steady" ? [] : [enrollment]),
			{ name: "TS_SERVE_CONFIG", value: "/etc/serve/serve.json" },
		],
		volumeMounts: [
			{ name: "tail-state", mountPath: "/tmp" },
			...(state === "temporary" ? [] : [{ name: "device", mountPath: stateMount }]),
			{ name: "tail-socket", mountPath: "/var/run/tailscale" },
			{ name: "serve", mountPath: "/etc/serve", readOnly: true },
		],
	};
}

export function transport(
	config: Relay,
	metadata: { name: string; namespace: string },
	labels: Record<string, string>,
	state: State = "temporary",
) {
	const spec: V1PodSpec = {
		serviceAccountName: metadata.name,
		...(config.pullSecret && { imagePullSecrets: [{ name: config.pullSecret }] }),
		automountServiceAccountToken: false,
		enableServiceLinks: false,
		securityContext: {
			runAsNonRoot: true,
			runAsUser: 1000,
			runAsGroup: 1000,
			fsGroup: 1000,
			seccompProfile: { type: "RuntimeDefault" },
		},
		volumes: [
			{
				name: "identity",
				secret: {
					secretName: "relay-ssh",
					defaultMode: 0o440,
					items: [
						{ key: "host", path: "host" },
						{ key: "authorized_key", path: "authorized_key" },
					],
				},
			},
			...(state === "temporary"
				? []
				: [{ name: "device", persistentVolumeClaim: { claimName: relayClaim } }]),
			{ name: "runtime", emptyDir: { medium: "Memory", sizeLimit: "1Mi" } },
			{ name: "tail-state", emptyDir: { medium: "Memory", sizeLimit: "32Mi" } },
			{ name: "tail-socket", emptyDir: { medium: "Memory", sizeLimit: "1Mi" } },
			{ name: "serve", configMap: { name: metadata.name } },
		],
		containers: [forwarder(config), tailnet(config, state)],
	};
	return [
		{
			apiVersion: "v1",
			kind: "ConfigMap",
			metadata,
			immutable: true,
			data: { "serve.json": JSON.stringify(serve) },
		},
		{
			apiVersion: "apps/v1",
			kind: "Deployment",
			metadata,
			spec: {
				replicas: 0,
				strategy: { type: "Recreate" },
				selector: { matchLabels: labels },
				template: { metadata: { labels }, spec },
			},
		},
	];
}
