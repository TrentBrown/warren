import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { KubernetesObject, V1Deployment, V1RoleBinding } from "@kubernetes/client-node";
import { parseAllDocuments } from "yaml";
import { z } from "zod";

import { inspectAutoscaler } from "./autoscaler.ts";
import { check, only, RehearsalFailure } from "./check.ts";
import { checkAddonInputs, resource } from "./manifest.ts";
import { fixture, readPlan } from "./mock-plan.ts";
import { inspectLoad } from "./pilot-a-load.ts";

const changes = z.object({
	resource_changes: z
		.array(
			z.object({
				address: z.string(),
				change: z.object({
					actions: z.tuple([z.literal("create")]),
					after: z.record(z.string(), z.unknown()),
				}),
			}),
		)
		.length(4),
	output_changes: z.object({ addons: z.object({ after: z.unknown() }) }),
});

export function inspectPlan(input: unknown) {
	const plan = changes.parse(input);
	const after = (address: string) =>
		only(
			plan.resource_changes.filter((r) => r.address === address),
			"unexpected UKS inventory",
		).change.after;
	const router = after("upcloud_router.uks");
	const network = after("upcloud_network.uks");
	const cluster = after("upcloud_kubernetes_cluster.warren");
	const workers = after('upcloud_kubernetes_node_group.workers["workers"]');
	const zone = "us-chi1";
	const subnet = "172.25.90.0/24";
	check(
		router.name === "pilot-a-example-router" &&
			network.name === "pilot-a-example-network" &&
			network.zone === zone &&
			network.router === z.string().min(1).parse(router.id),
		"unexpected network",
	);
	z.tuple([
		z.object({
			address: z.literal(subnet),
			family: z.literal("IPv4"),
			dhcp: z.literal(true),
			dhcp_default_route: z.literal(false),
		}),
	]).parse(network.ip_network);
	check(
		cluster.id === fixture.cluster_id &&
			cluster.name === "pilot-a-example" &&
			cluster.zone === zone &&
			cluster.plan === "dev-md" &&
			cluster.network === z.string().min(1).parse(network.id) &&
			cluster.fetch_kubeconfig === false,
		"unexpected cluster",
	);
	const filter = z.array(z.string()).length(2).parse(cluster.control_plane_ip_filter);
	check(filter.includes(subnet) && filter.includes("192.0.2.10/32"), "unexpected API access");
	check(
		workers.name === "workers" &&
			workers.cluster === cluster.id &&
			workers.plan === "STARTER-4xCPU-16GB" &&
			workers.node_count === 2,
		"unexpected worker group",
	);
	return readPlan(JSON.stringify(plan.output_changes.addons.after), 3);
}

export function documents(text: string): KubernetesObject[] {
	return parseAllDocuments(text, { logLevel: "error" }).map((doc) => {
		check(doc.errors.length === 0 && doc.warnings.length === 0, "invalid manifest");
		return doc.toJS({ maxAliasCount: 0 });
	});
}

export function inspectAddons(docs: KubernetesObject[]) {
	const bounds = inspectAutoscaler(docs, 3);
	const name = "cluster-autoscaler";
	const apiGroup = "rbac.authorization.k8s.io";
	for (const doc of docs) {
		const version =
			doc.kind === "ServiceAccount"
				? "v1"
				: doc.kind === "Deployment"
					? "apps/v1"
					: `${apiGroup}/v1`;
		check(doc.apiVersion === version, "unexpected add-on API version");
	}
	for (const kind of ["ServiceAccount", "Role", "RoleBinding", "ClusterRole", "ClusterRoleBinding"])
		resource(docs, kind, name, kind.startsWith("Cluster") ? undefined : "kube-system");
	for (const kind of ["Role", "ClusterRole"]) {
		const binding = resource<V1RoleBinding>(
			docs,
			`${kind}Binding`,
			name,
			kind === "Role" ? "kube-system" : undefined,
		);
		check(
			binding.roleRef.apiGroup === apiGroup &&
				binding.roleRef.name === name &&
				binding.roleRef.kind === kind &&
				isDeepStrictEqual(binding.subjects, [
					{ name, kind: "ServiceAccount", namespace: "kube-system" },
				]),
			"unexpected role binding",
		);
	}
	const dep = resource<V1Deployment>(docs, "Deployment", name, "kube-system");
	const pod = dep.spec?.template.spec;
	check(
		dep.spec?.replicas === 1 &&
			pod?.serviceAccountName === name &&
			pod.containers.length === 1 &&
			!pod.initContainers?.length &&
			pod.containers[0]?.env?.length === 2 &&
			!pod.containers[0]?.envFrom?.length,
		"unexpected autoscaler template",
	);
	const c = pod.containers[0];
	check(
		c?.image === "ghcr.io/upcloudltd/autoscaler:v1.29.5" &&
			isDeepStrictEqual(c.command, [
				"/cluster-autoscaler",
				"--cloud-provider=upcloud",
				"--stderrthreshold=info",
				"--scale-down-enabled=true",
				"--v=4",
			]) &&
			isDeepStrictEqual(c.args, ["--nodes=2:3:workers", "--max-nodes-total=3"]),
		"unexpected autoscaler invocation",
	);
	return bounds;
}

async function preview() {
	check(process.argv.length === 2, "unexpected arguments");
	const root = join(import.meta.dir, "../..");
	const plan = inspectPlan(JSON.parse(await Bun.stdin.text()));
	inspectLoad(documents(readFileSync(join(root, "deploy/upcloud/pilot-a/load.yaml"), "utf8")));
	checkAddonInputs(join(root, "deploy/k8s/overlays/upcloud/addons"));
	const render = Bun.spawnSync(
		[process.execPath, "--no-env-file", join(root, "scripts/render-upcloud-addons.ts")],
		{ stdin: Buffer.from(JSON.stringify(plan)) },
	);
	check(render.success, "render failed");
	const workers = inspectAddons(documents(render.stdout.toString()));
	console.log(
		JSON.stringify(
			{
				mode: "Pilot A offline preview only. No provisioning or observed scaling.",
				zone: "us-chi1",
				cluster: "dev-md",
				group: "workers",
				plan: "STARTER-4xCPU-16GB",
				initial: 2,
				workers,
				prediction:
					"Assume healthy eligible workers with distinct hostnames, enough resources, compatible autoscaler and successful drain.",
				stages: [
					{ workers: 2, placed: 2, waiting: 1 },
					{ workers: 3, placed: 3, waiting: 0 },
					{ workers: 2, placed: 0, waiting: 0 },
				],
			},
			null,
			2,
		),
	);
}

if (import.meta.main) {
	try {
		await preview();
	} catch (error) {
		console.error(
			"Pilot A preview failed:",
			error instanceof RehearsalFailure ? error.message : "invalid mock plan or manifest",
		);
		process.exitCode = 1;
	}
}
