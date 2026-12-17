// Shared by the application render and the infrastructure-only preview.
import { realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import type { KubernetesObject } from "@kubernetes/client-node";
import { check, only } from "./check.ts";

export function resource<T extends KubernetesObject>(
	docs: KubernetesObject[],
	kind: string,
	name: string,
	namespace?: string,
): T {
	return only(
		docs.filter(
			(d) => d.kind === kind && d.metadata?.name === name && d.metadata.namespace === namespace,
		),
		"missing or duplicate UKS resource",
	) as T;
}

export function regularFile(path: string) {
	check(realpathSync(path) === path, "unexpected link in render inputs");
	check(statSync(path).isFile(), "expected regular manifest");
}

// Match the default renderer inputs. Check before either subprocess starts.
export function checkAddonInputs(dir: string) {
	for (const file of ["autoscaler-rbac.yaml", "cluster-autoscaler.yaml"])
		regularFile(join(dir, file));
}
