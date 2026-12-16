import type { KubernetesObject, V1Deployment } from "@kubernetes/client-node";
import { resource } from "../application.ts";
import { check } from "../check.ts";
import { literals, named } from "../containers.ts";
import type { Profile } from "./profile.ts";

function settings(p: Profile) {
	const prefix = `ghcr.io/${p.owner}/warren`;
	return {
		WARREN_K8S_AGENT_IMAGE: `${prefix}-agent:${p.revision}`,
		WARREN_K8S_INIT_IMAGE: `${prefix}-workspace-init:${p.revision}`,
		WARREN_GIT_AUTHOR_NAME: p.gitName,
		WARREN_GIT_AUTHOR_EMAIL: p.gitEmail,
		WARREN_K8S_IMAGE_PULL_POLICY: "Always",
	};
}

export function overlay(p: Profile) {
	const env = Object.entries(settings(p)).map(([name, value]) => ({ name, value }));
	const patch = {
		apiVersion: "apps/v1",
		kind: "Deployment",
		metadata: { name: "warren", namespace: "warren" },
		spec: { template: { spec: { containers: [{ name: "warren", env }] } } },
	};
	return {
		apiVersion: "kustomize.config.k8s.io/v1beta1",
		kind: "Kustomization",
		resources: ["../upcloud"],
		images: [
			{ name: "ghcr.io/OWNER/warren", newName: `ghcr.io/${p.owner}/warren`, newTag: p.revision },
		],
		patches: [{ patch: JSON.stringify(patch) }],
	};
}

export function checkPilot(docs: KubernetesObject[], p: Profile) {
	const dep = resource<V1Deployment>(docs, "Deployment", "warren", "warren");
	const c = named(dep.spec?.template.spec?.containers, "warren");
	check(c.image === `ghcr.io/${p.owner}/warren:${p.revision}`, "server image");
	const env = literals(c);
	for (const [key, value] of Object.entries(settings(p)))
		check(env[key] === value, "pilot settings");
	check(env.WARREN_K8S_MAX_PROJECT_CONCURRENCY === "3", "project cap");
}
