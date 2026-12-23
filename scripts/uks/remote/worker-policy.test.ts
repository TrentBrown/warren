import { expect, test } from "bun:test";
import { namespace } from "../../../src/runtime/remote/pod.ts";
import { hostFixture } from "./host-fixture.ts";
import { workerPolicy } from "./worker-policy.ts";

test("review delta transitions the existing hold and pairs only worker and persistent relay", () => {
	using f = hostFixture();
	const contract = f.link.contract;
	const policy = workerPolicy(JSON.stringify(contract));
	expect(policy.authorizeOnce).toMatchObject([
		{
			kind: "ResourceQuota",
			metadata: { name: "hold", namespace },
			spec: { hard: { pods: "1", "count/pods": "1", secrets: "0", services: "0" } },
		},
		{ kind: "Role", metadata: { name: "external-controller" } },
	]);
	expect(policy.relock).toMatchObject([
		{ kind: "Role" },
		{
			kind: "ResourceQuota",
			metadata: { name: "hold" },
			spec: { hard: { pods: "0", "count/pods": "0", persistentvolumeclaims: "1" } },
		},
	]);
	expect(JSON.stringify(policy.relock)).not.toContain('"create"');
	expect(JSON.stringify(policy.authorizeOnce)).toContain('"create"');
	expect(policy.storage).toMatchObject([
		{ metadata: { name: "hold" } },
		{
			kind: "PersistentVolumeClaim",
			metadata: { name: "fixture" },
			spec: { accessModes: ["ReadWriteOnce"], resources: { requests: { storage: "10Gi" } } },
		},
	]);
	const network = policy.prepare.filter((o) => o?.kind === "NetworkPolicy");
	const select = (ns: string) => ({
		namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": ns } },
	});
	const run = { "warren.io/run-id": contract.runId };
	const ports = [{ protocol: "TCP", port: 8443 }];
	expect(network).toMatchObject([
		{
			metadata: { namespace },
			spec: {
				podSelector: { matchLabels: run },
				ingress: [],
				egress: [{ ports, to: [select("warren-relay")] }],
			},
		},
		{
			metadata: { namespace: "warren-relay" },
			spec: {
				ingress: [{ ports, from: [{ ...select(namespace), podSelector: { matchLabels: run } }] }],
			},
		},
	]);
	expect(JSON.stringify(network)).not.toContain("ipBlock");
	expect(policy.prepare.some((o) => o?.kind === "ValidatingAdmissionPolicyBinding")).toBe(true);
	expect(() => workerPolicy(JSON.stringify({ ...contract, admit: true }))).toThrow();
});
