import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { parseAllDocuments } from "yaml";

const input = {
	cluster_id: "00000000-0000-4000-8000-000000000010",
	groups: { workers: { min: 2, max: 3 } },
};

function render(data: unknown, ...args: string[]) {
	return Bun.spawnSync(
		[process.execPath, join(import.meta.dir, "render-upcloud-addons.ts"), ...args],
		{
			stdin: Buffer.from(JSON.stringify(data)),
		},
	);
}

function objects(data: unknown, ...args: string[]) {
	const result = render(data, ...args);
	expect(result.exitCode, result.stderr.toString()).toBe(0);
	const yaml = result.stdout.toString();
	expect(yaml).not.toMatch(/REPLACE_IMAGE_TAG|OWNER|\$\{UPCLOUD_CLUSTER_ID\}/);
	const docs = parseAllDocuments(yaml).map((doc) => {
		expect(doc.errors).toEqual([]);
		return doc.toJS();
	});
	return new Map(docs.map((doc) => [`${doc.kind}/${doc.metadata.name}`, doc]));
}

// The dedicated UKS job requires kubectl. The general Bun suite can run without it.
describe("render-upcloud-addons", () => {
	const renderTest = test.skipIf(!Bun.which("kubectl"));

	renderTest("install only the autoscaler and its RBAC, referencing an existing Secret", () => {
		const resources = objects(input);
		expect([...resources.keys()].sort()).toEqual([
			"ClusterRole/cluster-autoscaler",
			"ClusterRoleBinding/cluster-autoscaler",
			"Deployment/cluster-autoscaler",
			"Role/cluster-autoscaler",
			"RoleBinding/cluster-autoscaler",
			"ServiceAccount/cluster-autoscaler",
		]);
		const pod = resources.get("Deployment/cluster-autoscaler").spec.template.spec;
		expect(pod.serviceAccountName).toBe("cluster-autoscaler");
		for (const kind of ["Role", "ClusterRole"]) {
			const binding = resources.get(`${kind}Binding/cluster-autoscaler`);
			expect(binding.roleRef).toMatchObject({ kind, name: "cluster-autoscaler" });
			expect(binding.subjects).toEqual([
				{ kind: "ServiceAccount", name: pod.serviceAccountName, namespace: "kube-system" },
			]);
		}
		const [container] = pod.containers;
		expect(container.command).toContain("--cloud-provider=upcloud");
		expect(container.command.some((arg: string) => arg.startsWith("--nodes="))).toBe(false);
		expect(container.args).toEqual(["--nodes=2:3:workers", "--max-nodes-total=3"]);
		expect(container.env).toContainEqual({ name: "UPCLOUD_CLUSTER_ID", value: input.cluster_id });
		expect(container.env).toContainEqual({
			name: "UPCLOUD_TOKEN",
			valueFrom: { secretKeyRef: { name: "upcloud-autoscaler", key: "token" } },
		});
	});

	renderTest("set each group range and sum the maxima", () => {
		const resources = objects({
			...input,
			groups: { workers: { min: 2, max: 5 }, burst: { min: 1, max: 4 } },
		});
		const [container] = resources.get("Deployment/cluster-autoscaler").spec.template.spec
			.containers;
		expect(container.args).toEqual([
			"--nodes=2:5:workers",
			"--nodes=1:4:burst",
			"--max-nodes-total=9",
		]);
	});

	renderTest("select warm images and gVisor independently", () => {
		const warm = objects(input, "--warm", "example:abc123");
		expect(warm.has("RuntimeClass/gvisor")).toBe(false);
		expect(warm.has("DaemonSet/gvisor-installer")).toBe(false);
		const pod = warm.get("Deployment/warren-placeholder").spec.template.spec;
		expect(pod.initContainers[0].image).toBe("ghcr.io/example/warren-workspace-init:abc123");
		expect(pod.containers[0].image).toBe("ghcr.io/example/warren-agent:abc123");
		expect(warm.has("PriorityClass/warren-overprovisioning")).toBe(true);
		const sandbox = objects(input, "--gvisor");
		expect(sandbox.has("RuntimeClass/gvisor")).toBe(true);
		expect(sandbox.has("DaemonSet/gvisor-installer")).toBe(true);
		expect(sandbox.has("Deployment/warren-placeholder")).toBe(false);
		const both = objects(input, "--warm", "example:abc123", "--gvisor");
		expect(both.has("Deployment/warren-placeholder")).toBe(true);
		expect(both.has("RuntimeClass/gvisor")).toBe(true);
	});

	test("reject incomplete or unsafe inputs without printing a partial manifest", () => {
		for (const result of [
			render({ groups: input.groups }),
			render({ ...input, cluster_id: "missing-cluster-id" }),
			render({ ...input, groups: {} }),
			render({ ...input, groups: { workers: { min: 2, max: 1 } } }),
			render({ ...input, groups: { "bad:name": { min: 1, max: 2 } } }),
			render(input, "--warm"),
			render(input, "--warm", "example-:abc123"),
			render(input, "--warm", "team--name:abc123"),
			render(input, "--warm", "example:REPLACE_IMAGE_TAG"),
			render(input, "--unknown"),
		]) {
			expect(result.exitCode).not.toBe(0);
			expect(result.stdout.length).toBe(0);
			expect(result.stderr.toString()).toContain("Cannot render UKS add-ons");
		}
	});
});
