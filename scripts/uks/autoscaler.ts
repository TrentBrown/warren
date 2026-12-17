import type { KubernetesObject, V1Deployment } from "@kubernetes/client-node";
import { check, only } from "./check.ts";
import { credential, literals, named } from "./containers.ts";
import { resource } from "./manifest.ts";
import { fixture } from "./mock-plan.ts";

export function inspectAutoscaler(docs: KubernetesObject[], expectedMax: 3 | 10 | 20 = 10) {
	const kinds = [
		"ServiceAccount",
		"Role",
		"RoleBinding",
		"ClusterRole",
		"ClusterRoleBinding",
		"Deployment",
	];
	check(
		docs.length === kinds.length &&
			kinds.every((k) =>
				docs.some((d) => d.kind === k && d.metadata?.name === "cluster-autoscaler"),
			),
		"unexpected UKS add-ons",
	);
	const dep = resource<V1Deployment>(docs, "Deployment", "cluster-autoscaler", "kube-system");
	const c = named(dep.spec?.template.spec?.containers, "cluster-autoscaler");
	credential(c, "UPCLOUD_TOKEN", "upcloud-autoscaler", "token");
	check(literals(c).UPCLOUD_CLUSTER_ID === fixture.cluster_id, "mock cluster ID");
	const flags = [...(c.command ?? []), ...(c.args ?? [])];
	const flag = (key: string) =>
		only(
			flags.filter((arg) => arg.split("=")[0] === key),
			"missing or duplicate autoscaler flag",
		);
	check(
		flag("--cloud-provider") === "--cloud-provider=upcloud" &&
			flag("--scale-down-enabled") === "--scale-down-enabled=true",
		"autoscaler provider and drain",
	);
	const group = flag("--nodes");
	check(
		group === `--nodes=2:${expectedMax}:workers` &&
			flag("--max-nodes-total") === `--max-nodes-total=${expectedMax}`,
		"autoscaler limits",
	);
	const [min, max] = group.slice("--nodes=".length).split(":");
	return { min: Number(min), max: Number(max) };
}
