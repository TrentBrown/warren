import { expect, test } from "bun:test";
import { workerPod } from "../../../src/runtime/remote/pod.ts";
import { binding, scope, serviceLink, workerConfig } from "../../../src/runtime/remote/profile.ts";
import { hostFixture } from "./host-fixture.ts";
import { render } from "./render.ts";
import { workerPolicy } from "./worker-policy.ts";

const image = `example.invalid/warren-interactive@sha256:${"4".repeat(64)}`;
const interactive = { image, proxyIp: "10.0.0.10" };
test("bind the interactive image and proxy exclusively to a private worker link", () => {
	using f = hostFixture();
	const c = { ...f.link.contract, pullSecret: "worker-pull-a" };
	const make = (contract: object) =>
		workerConfig(
			{
				apiKey: f.profile.apiKey,
				callbackKey: f.profile.callbackKey,
				mode: "relay-worker",
				link: { ...f.link, access: "worker", contract },
				signingKey: f.direct.signingKey,
			},
			f.profilePath,
		);
	const target = { ...c, interactive };
	expect(() => render(JSON.stringify(target))).toThrow();
	expect(serviceLink.safeParse({ ...f.link, contract: target }).success).toBe(false);
	for (const bad of [
		{ ...f.link.contract, interactive },
		{ ...target, interactive: null },
		...[f.link.apiIp, f.link.podIp, c.callbackIp, "127.0.0.1", "8.8.8.8", "10.0.0.1:3128"].map(
			(proxyIp) => ({ ...c, interactive: { image, proxyIp } }),
		),
		{ ...c, interactive: { ...interactive, token: "no" } },
		...[
			image.replace("example", "another"),
			image.split("@")[0],
			c.init,
			c.worker,
			image.slice(0, -64) + c.init.slice(-64),
			image.slice(0, -64) + c.worker.slice(-64),
		].map((image) => ({ ...c, interactive: { ...interactive, image } })),
	])
		expect(() => make(bad)).toThrow();
	const current = make(target);
	for (const other of [
		make(c),
		make({ ...c, interactive: { ...interactive, proxyIp: "10.0.0.11" } }),
		make({ ...c, interactive: { ...interactive, image: image.slice(0, -64) + "5".repeat(64) } }),
	]) {
		expect(binding(current)).not.toBe(binding(other));
		expect(scope(current.link)).not.toBe(scope(other.link));
	}
});
test("keep the terminal and its memory separate from the fixture and controller", () => {
	using f = hostFixture();
	const c = { ...f.link.contract, pullSecret: "worker-pull-a" as const };
	const before = workerPod(c, "control-sentinel").spec;
	const input = { ...c, interactive };
	const pod = workerPod(input, "control-sentinel").spec;
	const stage = pod?.initContainers?.[1];
	if (!before?.initContainers?.[0] || !stage) throw Error("Missing stage");
	expect(stage?.name).toBe("interactive");
	expect(stage?.image).toBe(image);
	expect(stage?.command).toEqual(["/usr/local/bin/python3", "-IB", "/opt/session.py", "wait"]);
	expect(stage?.volumeMounts).toEqual([{ name: "session", mountPath: "/tmp" }]);
	expect(stage?.env).toEqual([
		{ name: "TASK_RUN", value: c.runId },
		{ name: "TASK_UID", valueFrom: { fieldRef: { apiVersion: "v1", fieldPath: "metadata.uid" } } },
		{ name: "HTTPS_PROXY", value: "http://10.0.0.10:3128" },
	]);
	expect(stage?.securityContext).toEqual({
		...before?.containers[0]?.securityContext,
		readOnlyRootFilesystem: true,
	});
	expect(JSON.stringify(stage)).not.toContain("control-sentinel");
	expect(pod).toEqual({
		...before,
		securityContext: { ...before?.securityContext, supplementalGroupsPolicy: "Strict" },
		initContainers: [before?.initContainers?.[0], stage],
		volumes: [
			...(before?.volumes ?? []),
			{ name: "session", emptyDir: { medium: "Memory", sizeLimit: "256Mi" } },
		],
	});
	const policy = workerPolicy(JSON.stringify(input));
	const base = workerPolicy(JSON.stringify(c));
	expect(policy.authorizeOnce).toEqual(base.authorizeOnce);
	expect(policy.relock).toEqual(base.relock);
	expect(policy.storage).toEqual(base.storage);
	const expected = structuredClone(base.prepare);
	const network = expected[3] as { spec: { egress: unknown[] } };
	network.spec.egress.push({
		to: [
			{
				namespaceSelector: {
					matchLabels: { "kubernetes.io/metadata.name": `warren-egress-${c.runId.slice(4)}` },
				},
				podSelector: { matchLabels: { "warren.io/run-id": c.runId } },
			},
		],
		ports: [{ protocol: "TCP", port: 3128 }],
	});
	const admission = JSON.stringify(policy.prepare[4]);
	for (const field of [
		"dyn(object.spec.securityContext)",
		"supplementalGroupsPolicy",
		"Strict",
		"dyn(object.spec.initContainers[1])",
		"shareProcessNamespace",
		image,
		"readOnlyRootFilesystem",
		"metadata.uid",
		"256Mi",
		"terminationMessagePath",
	])
		expect(admission).toContain(field);
	expected[4] = policy.prepare[4];
	expect(expected).toEqual(policy.prepare);
});
