import { expect, test } from "bun:test";
import { join } from "node:path";
import type { V1Deployment } from "@kubernetes/client-node";
import { hostFixture } from "./host-fixture.ts";
import { installation } from "./persistent.ts";

function example(contract: ReturnType<typeof hostFixture>["link"]["contract"]) {
	return {
		phase: "steady",
		storage: {
			name: "upcloud-block-storage-maxiops-encrypted",
			provisioner: "storage.csi.upcloud.com",
			encryption: "data-at-rest",
			reclaimPolicy: "Retain",
		},
		relay: {
			contract,
			apiIp: "10.50.0.1",
			sshImage: `example.invalid/warren-forwarder@sha256:${"3".repeat(64)}`,
			tailImage: `example.invalid/warren-tailscale@sha256:${"4".repeat(64)}`,
			pullSecret: "relay-pull-a",
		},
	};
}
const labels = {
	"app.kubernetes.io/name": "warren-transport",
	"app.kubernetes.io/instance": "warren-relay",
};
const ports = [{ protocol: "TCP", port: 8443 }];
function peer(name: string, matchLabels: Record<string, string>) {
	return {
		namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": name } },
		podSelector: { matchLabels },
	};
}

test("diagnostic permissions change per run while the installation stays stopped and isolated", () => {
	using f = hostFixture();
	const data = example(f.link.contract);
	const render = (runId: string) =>
		installation(
			JSON.stringify({
				...data,
				relay: { ...data.relay, contract: { ...data.relay.contract, runId } },
			}),
		);
	const a = render("run_000000000001");
	const b = render("run_000000000002");
	expect(a.stopped).toEqual(b.stopped);
	expect(a.foundation).toHaveLength(11);
	expect(a.foundation).toEqual(b.foundation);
	for (const name of ["warren-relay", "warren-diagnostics", "warren-external-workers"]) {
		expect(a.foundation).toContainEqual({
			apiVersion: "v1",
			kind: "Namespace",
			metadata: { name, labels: { "pod-security.kubernetes.io/enforce": "restricted" } },
		});
		expect(a.foundation).toContainEqual({
			apiVersion: "v1",
			kind: "ResourceQuota",
			metadata: { name: "hold", namespace: name },
			spec: {
				hard: {
					pods: "0",
					"count/pods": "0",
					services: "0",
					secrets: "0",
					persistentvolumeclaims: "0",
				},
			},
		});
		expect(a.foundation).toContainEqual({
			apiVersion: "networking.k8s.io/v1",
			kind: "NetworkPolicy",
			metadata: { name: "isolate", namespace: name },
			spec: { podSelector: {}, policyTypes: ["Ingress", "Egress"], ingress: [], egress: [] },
		});
	}
	expect(a.stopped.map((o) => o.kind)).toEqual(["Service", "ConfigMap", "Deployment"]);
	expect(a.stopped[0]).toMatchObject({
		spec: { type: "ClusterIP", clusterIP: f.link.contract.callbackIp, selector: labels, ports },
	});
	for (const [result, id] of [
		[a, "000000000001"],
		[b, "000000000002"],
	] as const) {
		const v = { "app.kubernetes.io/name": "warren-verifier", "warren.io/run-id": `run_${id}` };
		const reader = { namespace: "warren-external-workers", name: "warren-api-reader" };
		expect(result.diagnostic).toMatchObject([
			{
				kind: "NetworkPolicy",
				metadata: { namespace: "warren-relay" },
				spec: {
					podSelector: { matchLabels: labels },
					policyTypes: ["Ingress"],
					ingress: [{ from: [peer("warren-diagnostics", v)], ports }],
				},
			},
			{
				kind: "NetworkPolicy",
				metadata: { namespace: "warren-diagnostics" },
				spec: {
					podSelector: { matchLabels: v },
					policyTypes: ["Egress"],
					egress: [{ to: [peer("warren-relay", labels)], ports }],
				},
			},
			{ kind: "ServiceAccount", metadata: reader, automountServiceAccountToken: false },
			{
				kind: "Role",
				rules: [
					{
						apiGroups: [""],
						resources: ["pods"],
						resourceNames: [`run-run-${id}`],
						verbs: ["get"],
					},
				],
			},
			{
				kind: "RoleBinding",
				subjects: [{ kind: "ServiceAccount", ...reader }],
				roleRef: { kind: "Role", name: "warren-read-one" },
			},
		]);
	}
});

test("only the overlay mounts the single-pod disk and enrollment is explicit", () => {
	using f = hostFixture();
	for (const phase of ["steady", "enroll"]) {
		const plan = installation(JSON.stringify({ ...example(f.link.contract), phase }));
		expect(plan.storageRequest.spec).toEqual({
			accessModes: ["ReadWriteOncePod"],
			storageClassName: "upcloud-block-storage-maxiops-encrypted",
			volumeMode: "Filesystem",
			resources: { requests: { storage: "1Gi" } },
		});
		const deploy = plan.stopped[2] as V1Deployment;
		expect(deploy.spec).toMatchObject({
			replicas: 0,
			strategy: { type: "Recreate" },
			selector: { matchLabels: labels },
			template: { metadata: { labels } },
		});
		const pod = deploy.spec?.template.spec;
		if (!pod) throw new Error();
		expect(pod.automountServiceAccountToken).toBe(false);
		expect(pod.securityContext).toMatchObject({
			runAsNonRoot: true,
			runAsUser: 1000,
			runAsGroup: 1000,
			fsGroup: 1000,
		});
		expect(pod.initContainers).toBeUndefined();
		expect(pod.volumes?.filter((v) => v.persistentVolumeClaim)).toEqual([
			{ name: "device", persistentVolumeClaim: { claimName: "warren-relay-state" } },
		]);
		expect(pod.volumes?.filter((v) => v.emptyDir?.medium === "Memory")).toHaveLength(3);
		expect(
			pod.containers
				.filter((c) => c.volumeMounts?.some((v) => v.name === "device"))
				.map((c) => c.name),
		).toEqual(["tailnet"]);
		const tail = pod.containers[1];
		expect(tail?.securityContext).toEqual({
			allowPrivilegeEscalation: false,
			readOnlyRootFilesystem: true,
			capabilities: { drop: ["ALL"] },
		});
		expect(tail?.volumeMounts).toEqual([
			{ name: "tail-state", mountPath: "/tmp" },
			{ name: "device", mountPath: "/var/lib/warren-relay" },
			{ name: "tail-socket", mountPath: "/var/run/tailscale" },
			{ name: "serve", mountPath: "/etc/serve", readOnly: true },
		]);
		expect(tail?.env?.filter((v) => v.name === "TS_STATE_DIR")).toEqual([
			{ name: "TS_STATE_DIR", value: "/var/lib/warren-relay/tailscale" },
		]);
		expect(tail?.env).toContainEqual({ name: "TS_HOSTNAME", value: "warren-relay" });
		expect(tail?.env?.filter((v) => v.name === "TS_AUTHKEY")).toEqual(
			phase === "steady"
				? []
				: [
						{
							name: "TS_AUTHKEY",
							valueFrom: { secretKeyRef: { name: "relay-enrollment", key: "authkey" } },
						},
					],
		);
	}
});
test("private or unsupported inputs are refused without echoing them", () => {
	using f = hostFixture();
	const input = example(f.link.contract);
	for (const override of [
		{ phase: "auto" },
		{ storage: { ...input.storage, reclaimPolicy: "Delete" } },
		{ storage: { ...input.storage, encryption: "none" } },
		{ relay: { ...input.relay, tailImage: "unpinned" } },
		{ secret: "SENTINEL" },
	]) {
		const proc = Bun.spawnSync(
			[process.execPath, "--no-env-file", join(import.meta.dir, "persistent.ts")],
			{ stdin: Buffer.from(JSON.stringify({ ...input, ...override })) },
		);
		expect(proc.exitCode).toBe(1);
		expect(proc.stdout.length).toBe(0);
		expect(proc.stderr.toString().trim()).toBe("Invalid public relay input or arguments");
	}
});
